import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, type RequestListener } from 'node:http'
import { test, type TestContext } from 'node:test'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { getRequestListener } from '@hono/node-server'
import { Hono } from 'hono'
import { Hono as Hono4 } from 'hono-v4'
import express from 'express'
import Fastify from 'fastify'
import Koa from 'koa'
import { createApp, toNodeListener } from 'h3'
import { z } from 'zod'
import { defineMcp, type McpHttpHandler } from '@redbao/better-mcp'
import { bearer } from '@redbao/better-mcp/auth'
import { toExpressHandler } from '@redbao/better-mcp/express'
import { toFastifyHandler } from '@redbao/better-mcp/fastify'
import { toHonoHandler } from '@redbao/better-mcp/hono'
import { toKoaHandler } from '@redbao/better-mcp/koa'
import { toNextJsHandler } from '@redbao/better-mcp/next-js'
import { toNodeHandler } from '@redbao/better-mcp/node'
import { toNuxtHandler } from '@redbao/better-mcp/nuxt'
import app from '../examples/hono.ts'
import { mcp as tabletop } from '../examples/mcp.ts'
import { lab } from './lab-client.ts'

const path = '/api/tools'

test('Hono reuses cached JSON with a charset and accepts fetch-only handlers', async () => {
  const init = callRequest('ping')
  init.headers.set('content-type', 'application/json; charset=utf-8')
  const app = new Hono()
  app.use('*', async (c, next) => { await c.req.json(); await next() })
  app.all('/parsed', toHonoHandler({
    async fetch() { assert.fail('The cached JSON should not be converted to a new Request') },
    async fetchParsed(request, payload) {
      assert.equal(request.bodyUsed, true)
      return Response.json(payload)
    },
  }))
  app.all('/raw', toHonoHandler({
    async fetch(request) { return Response.json(await request.json()) },
  }))
  for (const route of ['/parsed', '/raw']) {
    const response = await app.request(route, init)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), JSON.parse(init.body))
  }
})

async function serve(t: TestContext, handler: RequestListener) {
  const server = createServer(handler)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => {
    server.close(resolve)
    server.closeAllConnections()
  }))
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  return new URL(`http://127.0.0.1:${address.port}${path}?app=test`)
}

type Mount = (t: TestContext, mcp: McpHttpHandler) => Promise<URL>
function hono(App: typeof Hono | typeof Hono4, parseBody: boolean): Mount {
  return (t, mcp) => {
    // Hono 4 and 5 overload these methods differently. Both accept the same middleware here.
    const app = new App() as Hono
    if (parseBody) {
      app.use(path, async (c, next) => {
        if (c.req.method === 'POST') await c.req.json()
        await next()
      })
    }
    app.all(path, toHonoHandler(mcp))
    return serve(t, getRequestListener(app.fetch))
  }
}

const mounts = {
  'Hono 4': hono(Hono4, false),
  'Hono 4 with cached JSON': hono(Hono4, true),
  'Hono 5': hono(Hono, false),
  'Hono 5 with cached JSON': hono(Hono, true),
  Express(t, mcp) {
    const app = express()
    app.all(path, toExpressHandler(mcp))
    return serve(t, app)
  },
  'Express mounted after express.json()'(t, mcp) {
    const app = express()
    app.use(express.json())
    const router = express.Router()
    router.all('/tools', toExpressHandler(mcp))
    app.use('/api', router)
    return serve(t, app)
  },
  async Fastify(t, mcp) {
    const app = Fastify()
    app.all(path, toFastifyHandler(mcp))
    const address = await app.listen({ host: '127.0.0.1', port: 0 })
    t.after(() => app.close())
    return new URL(path + '?app=test', address)
  },
  Koa(t, mcp) {
    const app = new Koa()
    // Koa owns the response pipeline and reports a client disconnect to app.on('error').
    app.on('error', (error, ctx) => {
      if (!ctx.res.destroyed || error.code !== 'ERR_STREAM_PREMATURE_CLOSE') throw error
    })
    const handle = toKoaHandler(mcp)
    app.use(ctx => ctx.path === path ? handle(ctx) : undefined)
    return serve(t, app.callback())
  },
  'Nuxt via H3'(t, mcp) {
    const app = createApp()
    app.use(path, toNuxtHandler(mcp))
    return serve(t, toNodeListener(app))
  },
  'node:http'(t, mcp) {
    return serve(t, toNodeHandler(mcp))
  },
} satisfies Record<string, Mount>

function sample(t: TestContext) {
  const mcp = defineMcp({
    name: 'adapter-test',
    context: ({ request }) => ({
      user: request!.headers.get('x-test-user'),
      url: request!.url,
    }),
    tools: {
      add: {
        input: { a: z.number(), b: z.number().default(3) },
        execute: ({ a, b }, { user, url }) => ({ sum: a + b, user, url }),
      },
    },
  })
  t.after(() => mcp.close())
  return mcp
}

async function checkClient(endpoint: URL, mode: 'legacy' | { pin: '2026-07-28' }, customFetch?: typeof fetch) {
  const client = new Client({ name: 'adapter-client', version: '1' }, {
    versionNegotiation: { mode },
  })
  const transport = new StreamableHTTPClientTransport(endpoint, {
    requestInit: { headers: { 'x-test-user': 'Ada', origin: endpoint.origin } },
    ...(customFetch && { fetch: customFetch }),
  })
  try {
    await client.connect(transport)
    const { tools } = await client.listTools()
    assert.equal(tools[0]!.name, 'add')
    assert.deepEqual(tools[0]!.inputSchema.required, ['a'])
    const result = await client.callTool({ name: 'add', arguments: { a: 2 } })
    assert.deepEqual(result.structuredContent, { sum: 5, user: 'Ada', url: endpoint.href })
    const error = await client.callTool({ name: 'add', arguments: { a: 'bad' } })
    assert.equal(error.isError, true)
  } finally {
    await client.close()
  }
}

for (const [name, mount] of Object.entries(mounts)) {
  test(`${name} handles both MCP revisions and preserves the mounted URL`, async t => {
    const endpoint = await mount(t, sample(t))
    await checkClient(endpoint, 'legacy')
    await checkClient(endpoint, { pin: '2026-07-28' })
    const get = await fetch(endpoint)
    assert.equal(get.status, 405)
    assert.equal(get.headers.get('allow'), 'POST')
    const denied = await fetch(endpoint, { method: 'DELETE', headers: { origin: 'https://other.test' } })
    assert.equal(denied.status, 403)
  })
}

test('frameworks preserve auth headers, challenges and protected responses', async t => {
  const mcp = defineMcp({
    name: 'protected-route',
    auth: bearer(id => ({ user: { id }, scopes: [id] })),
    tools: { profile: { scopes: ['editor'], execute: (_, ctx) => ctx.user } },
  })
  t.after(() => mcp.close())
  const targets = {
    ...mounts,
    'Next.js': () => new URL('https://example.test/api/tools'),
  }
  for (const [name, mount] of Object.entries(targets)) {
    await t.test(name, async t => {
      const url = await mount(t, mcp)
      const call = (id?: string) => {
        const init = callRequest('profile')
        if (id) init.headers.set('authorization', 'Bearer ' + id)
        const request = new Request(url, init)
        return name === 'Next.js' ? toNextJsHandler(mcp).POST(request) : fetch(request)
      }
      const missing = await call()
      assert.equal(missing.status, 401)
      assert.match(missing.headers.get('www-authenticate') ?? '', /^Bearer/)
      const denied = await call('reader')
      assert.equal(denied.status, 403)
      assert.match(denied.headers.get('www-authenticate') ?? '', /insufficient_scope/)
      const allowed = await call('editor')
      assert.equal(allowed.status, 200)
      assert.match(allowed.headers.get('cache-control') ?? '', /no-store/)
      assert.match(await allowed.text(), /"structuredContent":\{"id":"editor"\}/)
    })
  }
})

test('Next.js App Router exports detached handlers', async t => {
  const { POST, GET, DELETE } = toNextJsHandler(sample(t))
  const url = new URL('https://example.test/api/tools?app=test')
  const request: typeof fetch = (url, init) => POST(new Request(url, init))
  await checkClient(url, 'legacy', request)
  await checkClient(url, { pin: '2026-07-28' }, request)
  assert.equal((await GET(new Request(url))).status, 405)
  assert.equal((await DELETE(new Request(url, { method: 'DELETE' }))).status, 405)
})

test('Hono keeps routing and authentication in the host application', async () => {
  const app = new Hono()
  let requests = 0
  app.get('/other', c => c.text('unrelated'))
  app.use(path, async (c, next) => c.req.header('Authorization') ? next() : c.text('denied', 401))
  app.all(path, toHonoHandler({
    async fetch(request) {
      requests++
      return new Response(request!.headers.get('authorization'))
    },
  }))
  assert.equal(await (await app.request('/other')).text(), 'unrelated')
  assert.equal((await app.request(path, callRequest('ping'))).status, 401)
  assert.equal(requests, 0)
  const response = await app.request(path, { headers: { authorization: 'test' } })
  assert.equal(await response.text(), 'test')
  assert.equal(requests, 1)
})

test('Hono reports a body consumed outside its cache without calling a tool', async () => {
  const app = new Hono()
  app.use(path, async (c, next) => {
    await c.req.raw.json()
    await next()
  })
  app.all(path, toHonoHandler({ fetch: () => assert.fail('unexpected dispatch') }))
  assert.equal((await app.request(path, callRequest('ping'))).status, 400)
})

test('the Node bridge preserves the SDK body limit', async t => {
  const endpoint = await mounts['node:http'](t, sample(t))
  const init = callRequest('add')
  init.body += ' '.repeat(4 * 1024 * 1024)
  const response = await fetch(endpoint, init)
  assert.equal(response.status, 413)
  await response.body!.cancel()
})

test('MCP Test Lab replays the same cases against the Hono example over HTTP', async t => {
  t.after(() => tabletop.close())
  const origin = await serve(t, getRequestListener(app.fetch))
  for (const protocol of ['legacy', 'modern']) {
    const { ok, result } = await lab(new URL('/mcp', origin), ['cases', 'examples/mcp-cases.json'], { protocol })
    assert.equal(ok, true)
    assert.equal(result.passed, 5)
  }
})

function callRequest(name: string, signal?: AbortSignal) {
  return {
    method: 'POST',
    headers: new Headers({
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    }),
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name } }),
    ...(signal && { signal }),
  }
}

for (const name of ['Hono 5 with cached JSON', 'Express', 'Fastify', 'Koa', 'Nuxt via H3', 'node:http'] as const) {
  test(`${name} cancels a pending tool when the connection closes`, { timeout: 3000 }, async t => {
    const started = Promise.withResolvers<void>()
    const stopped = Promise.withResolvers<boolean>()
    const mcp = defineMcp({
      name: 'cancellation',
      tools: {
        wait: {
          execute: (_, { signal }) => {
            started.resolve()
            signal.addEventListener('abort', () => stopped.resolve(true), { once: true })
            return stopped.promise
          },
        },
      },
    })
    t.after(() => mcp.close())
    const url = await mounts[name](t, mcp)
    const controller = new AbortController()
    const pending = fetch(url, callRequest('wait', controller.signal)).catch(error => error)
    await started.promise
    controller.abort()
    await pending
    assert.equal(await stopped.promise, true)
  })
}
