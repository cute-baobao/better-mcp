import { defineMcp, defineMiddleware } from '@redbao/better-mcp/edge'
import { apiKey, bearer, defineAuth } from '@redbao/better-mcp/auth'
import { betterAuth } from '@redbao/better-mcp/better-auth'
import { trace } from '@redbao/better-mcp/middleware'
import { z } from 'zod'

const json = { responseMode: 'json' }
let writes = 0
let connectionsCancelled = 0
let waiting = 0
let requestAborts = 0
const tools = {
  echo: { input: { n: z.number() }, execute: ({ n }) => ({ n }) },
  large: { output: { maxBytes: 1 }, execute: () => 'too long' },
  slow: { timeout: 5000, execute: (_, { signal }) => new Promise(resolve => {
    waiting++
    signal.addEventListener('abort', () => {
      if (signal.reason?.code !== 'TOOL_TIMEOUT') connectionsCancelled++
      waiting--
      resolve('late')
    }, { once: true })
  }) },
}
const normal = defineMcp({ name: 'edge', http: json, tools })
const stream = defineMcp({ name: 'stream', tools })
const verify = value => value === 'read' || value === 'write' ? { user: { id: value }, scopes: [value] } : null
const plugins = {
  bearer: bearer(verify),
  key: apiKey(verify),
  custom: defineAuth(request => verify(request.headers.get('x-test-role'))),
  session: betterAuth({ api: { async getSession({ headers }) {
    const session = verify(headers.get('x-test-role'))
    if (session) return { ...session, session: { expiresAt: new Date(Date.now() + 60_000) } }
    return null
  } } }, { scopes: session => session.scopes }),
}
const secured = new Map(Object.entries(plugins).map(([name, auth]) => [name, defineMcp({
  name, auth, http: json, middleware: [trace()],
  tools: {
    me: { execute: async (_, ctx) => ({ actor: ctx.user.id, trace: ctx.traceId }) },
    save: {
      scopes: ['write'],
      input: { increment: z.number().default(1) },
      middleware: [defineMiddleware({
        access: ['user', 'request', 'input', 'result'],
        async handle(ctx, next) {
          if (ctx.request.method !== 'POST' || ctx.user.id !== 'write' || ctx.input.increment !== 1) throw Error('access')
          await next()
          if (ctx.result.actor !== ctx.user.id) throw Error('result')
        },
        mapResult: ({ actor, writes }) => ({ actor, writes }),
      })],
      execute: (_, ctx) => ({ actor: ctx.user.id, writes: ++writes, internal: true }),
    },
  },
})]))

// Exercise a real runtime Request signal without depending on proxy disconnect semantics.
async function cancellation(request) {
  const controller = new AbortController()
  let observed = 0
  const mcp = defineMcp({ name: 'abort', http: json, tools: {
    cancel: { execute: async (_, { signal }) => {
      signal.addEventListener('abort', () => { observed++ })
      controller.abort()
      await Promise.resolve()
      return 'late'
    } },
  } })
  try {
    const response = await mcp.fetch(new Request(request, { signal: controller.signal }))
    return Response.json({ status: response.status, observed, body: await response.text() })
  } finally { await mcp.close() }
}

export default {
  async fetch(request, _env, ctx) {
    const route = new URL(request.url).pathname.slice(1)
    if (route === 'health') return Response.json({
      writes, waiting, requestAborts, connectionsCancelled, methods: Object.keys(normal).sort(),
    })
    if (route === 'cancel') return cancellation(request)
    if (route === 'parsed') return normal.fetchParsed(request, await request.json())
    if (route === 'sse') return stream.fetch(request)
    if (route === 'mcp') {
      if (!request.headers.has('x-test-abort')) return normal.fetch(request)
      request.signal.addEventListener('abort', () => { requestAborts++ }, { once: true })
      const pending = normal.fetch(request)
      ctx?.waitUntil(pending.then(() => undefined))
      return pending
    }
    const protectedServer = secured.get(route)
    return protectedServer ? protectedServer.fetch(request) : new Response(null, { status: 404 })
  },
}
