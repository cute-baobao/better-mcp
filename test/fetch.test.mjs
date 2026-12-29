import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { z } from 'zod'
import { defineMcp } from '@redbao/better-mcp'

const endpoint = new URL('https://mcp.example.test/api/tools')

async function connect(t, server, headers = {}) {
  const client = new Client({ name: 'test', version: '1' }, { versionNegotiation: { mode: 'auto' } })
  t.after(() => client.close())
  const { fetch } = server
  await client.connect(new StreamableHTTPClientTransport(endpoint, {
    requestInit: { headers },
    fetch: (url, init) => fetch(new Request(url, init)),
  }))
  return client
}

function post(body, options = {}) {
  return new Request(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify(body),
    ...options,
  })
}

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
  assert.equal(client.getServerVersion().version, '1.2.3')
  const { tools: [tool] } = await client.listTools()
  assert.equal(tool.description, 'Length of the label')
  assert.deepEqual(tool.inputSchema.required, ['label'])
  assert.equal(tool.inputSchema.properties.label.type, 'string')
  assert.equal(tool.inputSchema.properties.label.description, 'The label')
  assert.equal(tool.inputSchema.properties.tag.default, 'v')
  const call = label => client.callTool({ name: 'format', arguments: { label } })
  assert.equal((await call('x')).isError, true)
  assert.equal((await call(123)).isError, true)
  assert.equal(runs, 0)
  assert.equal(transforms, 0)
  assert.equal((await call('abc')).content[0].text, 'v3.0')
  assert.equal(runs, 1)
  assert.equal(transforms, 1)
})

test('HTTP context is lazy, isolated by request and includes cancellation', async t => {
  let contexts = 0
  const bothStarted = Promise.withResolvers()
  const server = defineMcp({
    name: 'context',
    context: async ({ request, signal }) => {
      if (++contexts === 2) bothStarted.resolve()
      await bothStarted.promise
      return { user: request.headers.get('x-user'), original: request, originalSignal: signal }
    },
    tools: {
      info: {
        execute: (_, ctx) => ({
          user: ctx.user,
          sameRequest: ctx.original === ctx.request,
          sameSignal: ctx.originalSignal === ctx.signal && !ctx.signal.aborted,
          url: ctx.request.url,
        }),
      },
    },
  })
  t.after(() => server.close())
  const users = ['Ada', 'Lin']
  const clients = await Promise.all(users.map(user => connect(t, server, { 'x-user': user })))
  await clients[0].listTools()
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
  for (const [name, expected] of [['text', 'hello'], ['count', '42'], ['flag', 'false'], ['empty', 'null']]) {
    const result = await client.callTool({ name })
    assert.deepEqual(result.content, [{ type: 'text', text: expected }])
    assert.equal(result.structuredContent, undefined)
  }
  assert.deepEqual((await client.callTool({ name: 'none' })).content, [])
  const list = await client.callTool({ name: 'list' })
  assert.deepEqual(list.structuredContent, { items: [{ a: 1 }] })
  assert.deepEqual(JSON.parse(list.content[0].text), list.structuredContent.items)
  const object = await client.callTool({ name: 'object' })
  assert.deepEqual(object.structuredContent, { content: 'ordinary data', ok: true })
  const custom = await client.callTool({ name: 'custom' })
  assert.equal(serialized, 1)
  assert.deepEqual(custom.structuredContent, { sequence: 1 })
  assert.deepEqual(JSON.parse(custom.content[0].text), custom.structuredContent)
})

test('failures do not expose business data, raw input, stack traces or serialization errors', async t => {
  const fail = () => { throw new Error('private value') }
  const cyclic = {}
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
  assert.equal((await client.callTool({ name: 'ping' })).content[0].text, 'pong')
})

test('an aborted HTTP request reaches an in-flight tool', { timeout: 3000 }, async t => {
  const ready = Promise.withResolvers()
  const stopped = Promise.withResolvers()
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
  await accepted.body.cancel()
  const wrongContent = post({})
  wrongContent.headers.set('content-type', 'text/plain')
  assert.equal((await fetch(wrongContent)).status, 415)
  const malformed = await fetch(post({}, { body: '{' }))
  assert.equal(malformed.status, 400)
  assert.equal((await malformed.json()).error.code, -32700)
})
