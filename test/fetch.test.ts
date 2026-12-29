import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { z } from 'zod'
import { textOf } from './assertions.ts'
import { defineMcp, defineTool, type McpHttpHandler } from '@redbao/better-mcp'

const endpoint = new URL('https://mcp.example.test/api/tools')

async function connect(t: TestContext, server: McpHttpHandler, headers: HeadersInit = {}) {
  const client = new Client({ name: 'test', version: '1' }, { versionNegotiation: { mode: 'auto' } })
  t.after(() => client.close())
  const { fetch } = server
  await client.connect(new StreamableHTTPClientTransport(endpoint, {
    requestInit: { headers },
    fetch: (url, init) => fetch(new Request(url, init)),
  }))
  return client
}

function post(body: unknown, options: RequestInit = {}) {
  return new Request(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify(body),
    ...options,
  })
}

test('discovery preserves inline and standalone tool annotations, including false hints', async t => {
  const annotations = {
    title: 'Read', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false,
  }
  const server = defineMcp({
    name: 'annotated',
    tools: {
      read: { annotations, execute: () => 1 },
      write: defineTool({ annotations: { readOnlyHint: false }, execute: () => 2 }),
      plain: () => 3,
    },
  })
  t.after(() => server.close())
  const client = await connect(t, server)
  const { tools } = await client.listTools()
  assert.deepEqual(tools.find(tool => tool.name === 'read')?.annotations, annotations)
  assert.deepEqual(tools.find(tool => tool.name === 'write')?.annotations, { readOnlyHint: false })
  assert.equal(tools.find(tool => tool.name === 'plain')?.annotations, undefined)
  assert.throws(() => defineMcp({
    // @ts-expect-error Hints must be booleans even for untyped callers.
    name: 'bad', tools: { read: { annotations: { readOnlyHint: 'true' }, execute: () => 0 } },
  }), /annotations/)
})

test('legacy JSON responses are opt-in and preserve empty notification responses', async t => {
  const config = { name: 'counter', tools: { read: () => ({ count: 0 }) } }
  const normal = defineMcp(config)
  const json = defineMcp({ ...config, http: { responseMode: 'json' } })
  t.after(() => Promise.all([normal.close(), json.close()]))
  const call = { jsonrpc: '2.0', id: 0, method: 'tools/call', params: { name: 'read', arguments: {} } }
  const request = (accept: string | undefined, body: unknown = call) => post(body, {
    headers: { 'content-type': 'application/json', ...(accept && { accept }) },
  })
  for (const accept of [undefined, '*/*', 'application/json', 'application/json, text/event-stream']) {
    const original = await normal.fetch(request(accept))
    if (accept?.includes('text/event-stream')) {
      assert.match(original.headers.get('content-type') ?? '', /^text\/event-stream/)
      assert.match(await original.text(), /"count":0/)
    } else assert.equal(original.status, 406)
    const response = await json.fetch(request(accept))
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-type') ?? '', /^application\/json/)
    const message = await response.json()
    assert.equal(message.id, 0)
    assert.deepEqual(message.result.structuredContent, { count: 0 })
  }
  const ack = await json.fetch(request('application/json', { jsonrpc: '2.0', method: 'notifications/initialized' }))
  assert.equal(ack.status, 202)
  assert.equal(await ack.text(), '')
  assert.equal((await json.fetch(request('text/plain'))).status, 406)
  // @ts-expect-error Only auto and json are valid modes.
  assert.throws(() => defineMcp({ ...config, http: { responseMode: 'xml' } }), /responseMode/)
})

test('legacy JSON batches keep their array even when only one request needs a reply', async t => {
  const server = defineMcp({ name: 'batch', http: { responseMode: 'json' }, tools: {} })
  t.after(() => server.close())
  const send = (body: unknown) => server.fetch(post(body, {
    headers: { accept: 'application/json', 'content-type': 'application/json' },
  }))
  const ping = { jsonrpc: '2.0', id: 0, method: 'ping' }
  const note = { jsonrpc: '2.0', method: 'notifications/initialized' }
  const reply = { jsonrpc: '2.0', id: 0, result: {} }
  assert.deepEqual(await (await send(ping)).json(), reply)
  for (const batch of [[ping], [note, ping], [ping, note]]) {
    const response = await send(batch)
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-type') ?? '', /^application\/json/)
    assert.deepEqual(await response.json(), [reply])
  }
  const pair = await send([ping, { ...ping, id: 'second' }])
  assert.deepEqual(await pair.json(), [reply, { ...reply, id: 'second' }])
  const unknown = await send([{ ...ping, method: 'unknown' }])
  assert.equal(unknown.status, 200)
  assert.partialDeepStrictEqual(await unknown.json(), [{ id: 0, error: { code: -32601 } }])
  const ack = await send([note])
  assert.equal(ack.status, 202)
  assert.equal(await ack.text(), '')
  const empty = await send([])
  assert.equal(empty.status, 400)
  assert.equal((await empty.json()).error.code, -32600)
})

test('JSON mode keeps modern protocol routing, validation and errors', async t => {
  const server = defineMcp({ name: 'json', http: { responseMode: 'json' }, tools: { read: () => 'ok' } })
  t.after(() => server.close())
  const body = { jsonrpc: '2.0', id: 7, method: 'tools/call', params: {
    name: 'read', _meta: {
      'io.modelcontextprotocol/protocolVersion': '2026-07-28',
      'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' },
      'io.modelcontextprotocol/clientCapabilities': {},
    },
  } }
  const request = post(body)
  request.headers.set('mcp-protocol-version', '2026-07-28')
  request.headers.set('mcp-method', 'tools/call')
  request.headers.set('mcp-name', 'read')
  const invalid = request.clone()
  invalid.headers.set('mcp-name', 'wrong')
  const response = await server.fetch(request)
  assert.equal(response.status, 200)
  assert.equal((await response.json()).result.content[0].text, 'ok')
  assert.equal((await server.fetch(invalid)).status, 400)
  const oversized = post(body)
  oversized.headers.set('content-length', String(5 * 1024 * 1024))
  assert.equal((await server.fetch(oversized)).status, 413)
  const malformed = await server.fetch(post({}, { body: '{' }))
  assert.equal((await malformed.json()).error.code, -32700)
})

test('publishes the raw input schema, validates and transforms async input once', async t => {
  let runs = 0
  let transforms = 0
  const server = defineMcp({
    name: 'format',
    version: '1.2.3',
    tools: {
      format: {
        description: 'Length of the label',
        input: {
          label: z.string().min(2).describe('The label').transform(async text => {
            transforms++
            return text.length
          }),
          tag: z.string().default('v'),
        },
        execute: ({ label, tag }) => {
          runs++
          return tag + label.toFixed(1)
        },
      },
    },
  })
  t.after(() => server.close())
  const client = await connect(t, server)
  assert.equal(client.getServerVersion()?.version, '1.2.3')
  const { tools: [tool] } = await client.listTools()
  assert.ok(tool)
  assert.equal(tool.description, 'Length of the label')
  assert.deepEqual(tool.inputSchema.required, ['label'])
  assert.partialDeepStrictEqual(tool.inputSchema.properties, {
    label: { type: 'string', description: 'The label' }, tag: { default: 'v' },
  })
  const call = (label: unknown) => client.callTool({ name: 'format', arguments: { label } })
  assert.equal((await call('x')).isError, true)
  assert.equal((await call(123)).isError, true)
  assert.equal(runs, 0)
  assert.equal(transforms, 0)
  assert.equal(textOf(await call('abc')), 'v3.0')
  assert.equal(runs, 1)
  assert.equal(transforms, 1)
})

test('HTTP context is lazy, isolated by request and includes cancellation', async t => {
  let contexts = 0
  const bothStarted = Promise.withResolvers<void>()
  const server = defineMcp({
    name: 'context',
    context: async ({ request, signal }) => {
      if (++contexts === 2) bothStarted.resolve()
      await bothStarted.promise
      return { user: request!.headers.get('x-user'), original: request, originalSignal: signal }
    },
    tools: {
      info: {
        execute: (_, ctx) => ({
          user: ctx.user,
          sameRequest: ctx.original === ctx.request,
          sameSignal: ctx.originalSignal === ctx.signal && !ctx.signal.aborted,
          url: ctx.request!.url,
        }),
      },
    },
  })
  t.after(() => server.close())
  const users = ['Ada', 'Lin']
  const clients = await Promise.all(users.map(user => connect(t, server, { 'x-user': user })))
  await clients[0]!.listTools()
  assert.equal(contexts, 0)
  const results = await Promise.all(clients.map(client => client.callTool({ name: 'info' })))
  assert.equal(contexts, 2)
  assert.deepEqual(results.map(result => result.structuredContent), users.map(user => ({
    user, sameRequest: true, sameSignal: true, url: endpoint.href,
  })))
})

test('each kind of ordinary return value has a deterministic wire representation', async t => {
  let serialized = 0
  const server = defineMcp({
    name: 'values',
    tools: {
      text: () => 'hello',
      count: () => 42,
      flag: () => false,
      empty: () => null,
      none: () => undefined,
      list: async () => [{ a: 1 }],
      object: () => ({ content: 'ordinary data', ok: true }),
      custom: () => ({ toJSON: () => ({ sequence: ++serialized }) }),
    },
  })
  t.after(() => server.close())
  const client = await connect(t, server)
  for (const [name, expected] of [['text', 'hello'], ['count', '42'], ['flag', 'false'], ['empty', 'null']] as const) {
    const result = await client.callTool({ name })
    assert.deepEqual(result.content, [{ type: 'text', text: expected }])
    assert.equal(result.structuredContent, undefined)
  }
  assert.deepEqual((await client.callTool({ name: 'none' })).content, [])
  const list = await client.callTool({ name: 'list' })
  assert.deepEqual(list.structuredContent, { items: [{ a: 1 }] })
  assert.deepEqual(JSON.parse(textOf(list)), list.structuredContent.items)
  const object = await client.callTool({ name: 'object' })
  assert.deepEqual(object.structuredContent, { content: 'ordinary data', ok: true })
  const custom = await client.callTool({ name: 'custom' })
  assert.equal(serialized, 1)
  assert.deepEqual(custom.structuredContent, { sequence: 1 })
  assert.deepEqual(JSON.parse(textOf(custom)), custom.structuredContent)
})

test('failures do not expose business data, raw input, stack traces or serialization errors', async t => {
  const fail = () => { throw new Error('private value') }
  const cyclic: { self?: object } = {}
  cyclic.self = cyclic
  const server = defineMcp({
    name: 'failures',
    tools: {
      executeError: fail,
      validation: { input: { field: z.string().min(24, 'private value') }, execute: fail },
      transform: { input: { field: z.string().transform(fail) }, execute: fail },
      circular: () => cyclic,
      bigint: () => 3n,
      ping: () => 'pong',
    },
  })
  t.after(() => server.close())
  const client = await connect(t, server)
  for (const name of ['executeError', 'validation', 'transform', 'circular', 'bigint']) {
    const args = ['validation', 'transform'].includes(name) ? { field: 'raw input' } : {}
    const result = await client.callTool({ name, arguments: args })
    assert.equal(result.isError, true)
    assert.doesNotMatch(JSON.stringify(result), /private value|raw input|stack|node_modules|circular structure|BigInt/)
  }
  assert.equal(textOf(await client.callTool({ name: 'ping' })), 'pong')
})

test('an aborted HTTP request reaches an in-flight tool', { timeout: 3000 }, async t => {
  const ready = Promise.withResolvers<void>()
  const stopped = Promise.withResolvers<boolean>()
  const server = defineMcp({
    name: 'cancel',
    tools: {
      wait: {
        execute: (_, { signal }) => {
          ready.resolve()
          signal.addEventListener('abort', () => stopped.resolve(signal.aborted), { once: true })
          return stopped.promise
        },
      },
    },
  })
  t.after(() => server.close())
  const controller = new AbortController()
  const response = server.fetch(post({
    jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'wait' },
  }, { signal: controller.signal }))
  await ready.promise
  controller.abort()
  assert.equal(await stopped.promise, true)
  await (await response).body?.cancel()
})

test('fetch validates origins, methods, media types and malformed protocol messages', async t => {
  const server = defineMcp({ name: 'http', tools: { ping: () => 'pong' } })
  t.after(() => server.close())
  const fetch = server.fetch
  for (const method of ['GET', 'DELETE', 'OPTIONS']) {
    const response = await fetch(new Request(endpoint, { method }))
    assert.equal(response.status, 405)
    assert.equal(response.headers.get('allow'), 'POST')
  }
  for (const origin of ['null', 'https://other.test', 'http://mcp.example.test', 'https://mcp.example.test:9000']) {
    const request = post({})
    request.headers.set('origin', origin)
    assert.equal((await fetch(request)).status, 403)
  }
  const request = post({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
  request.headers.set('origin', endpoint.origin)
  const accepted = await fetch(request)
  assert.equal(accepted.status, 200)
  await accepted.body!.cancel()
  const wrongContent = post({})
  wrongContent.headers.set('content-type', 'text/plain')
  assert.equal((await fetch(wrongContent)).status, 415)
  const malformed = await fetch(post({}, { body: '{' }))
  assert.equal(malformed.status, 400)
  assert.equal((await malformed.json()).error.code, -32700)
})
