import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { test } from 'node:test'
import { McpServer, SUPPORTED_PROTOCOL_VERSIONS } from '@modelcontextprotocol/server'
import { defineMcp } from '@redbao/better-mcp'
import { bearer } from '@redbao/better-mcp/auth'
import { z } from 'zod'
import * as mini from 'zod/mini'

const http = { responseMode: 'json' } as const
const post = (message: unknown, signal?: AbortSignal) => new Request('https://test.example/mcp', {
  method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
  body: JSON.stringify(message), ...(signal && { signal }),
})
const call = (name: string, args?: unknown) => ({
  jsonrpc: '2.0', id: 'id"\\\n💡', method: 'tools/call', params: { name, arguments: args },
})

test('plain JSON calls reuse the compiled tools and validate each invocation exactly once', async t => {
  const registrations = t.mock.method(McpServer.prototype, 'registerTool')
  let transforms = 0
  let executions = 0
  const mcp = defineMcp({
    name: 'reuse', http,
    tools: {
      read: {
        input: { key: z.string().transform(async key => { transforms++; return key.toUpperCase() }) },
        execute: ({ key }) => ({ key, count: ++executions }),
      },
      other: () => 42,
    },
  })
  t.after(() => mcp.close())
  for (let i = 1; i <= 10; i++) {
    const body = call('read', { key: 'abc' })
    const response = await mcp.fetch(post(body))
    assert.equal(response.status, 200)
    const message = await response.json()
    assert.equal(message.id, body.id)
    assert.deepEqual(message.result.structuredContent, { key: 'ABC', count: i })
  }
  assert.equal(transforms, 10)
  assert.equal(executions, 10)
  assert.equal(registrations.mock.callCount(), 0)
})

test('single JSON calls match the SDK batch path for data, validation and failures', async t => {
  let serialized = 0
  const complex = { text: '🧪\n\t"\\', nested: [{ n: -1.5, value: null }], ['__proto__']: 42 }
  const secret = () => { throw new Error('private') }
  const mcp = defineMcp({
    name: 'equivalence', http,
    tools: {
      text: () => complex.text, none: () => undefined, flag: () => false, n: () => 0, empty: () => null,
      date: () => new Date(0), big: () => 1n, error: secret,
      list: () => [complex], object: () => complex,
      custom: () => ({ toJSON() { serialized++; return [complex] } }),
      checked: { input: { data: z.array(z.object({ value: z.string().min(2, 'private') })) }, execute: secret },
      transform: { input: { value: z.string().transform(secret) }, execute: secret },
    },
  })
  t.after(() => mcp.close())
  for (const request of [
    ...['text', 'none', 'flag', 'n', 'empty', 'date', 'big', 'error', 'list', 'object', 'custom', 'missing'].map(name => call(name)),
    call('checked', { data: [{ value: 5 }, { value: 'x' }] }), call('transform', { value: 'private' }),
    call('text', { extra: 'private' }), call('text', null),
  ]) {
    const single = await mcp.fetch(post(request))
    const batch = await mcp.fetch(post([request]))
    assert.equal(single.status, batch.status)
    assert.equal(single.headers.get('content-type'), batch.headers.get('content-type'))
    const message = await single.json()
    assert.deepEqual(message, (await batch.json())[0])
    assert.doesNotMatch(JSON.stringify(message), /private/)
  }
  assert.equal(serialized, 2)
})

test('concurrent calls with the same id keep request context and cancellation isolated', async t => {
  const ready = Promise.withResolvers<void>()
  let started = 0
  const mcp = defineMcp({
    name: 'abort', http,
    context: ({ request }) => ({ label: request!.headers.get('x-user') }),
    tools: { wait: { execute: (_, { label, signal, request }) => {
      if (++started === 2) ready.resolve()
      assert.equal(request!.headers.get('x-user'), label)
      return new Promise(resolve => signal.addEventListener('abort', () => resolve(label), { once: true }))
    } } },
  })
  t.after(() => mcp.close())
  const first = new AbortController()
  const invoke = async (user: string, signal?: AbortSignal) => {
    const request = post(call('wait'), signal)
    request.headers.set('x-user', user)
    const response = await mcp.fetch(request)
    assert.equal(await response.text(), '')
    return response.status
  }
  const a = invoke('A', first.signal)
  let finished = false
  const b = invoke('B').finally(() => { finished = true })
  await ready.promise
  first.abort()
  assert.equal(await a, 499)
  assert.equal(finished, false)
  await mcp.close()
  assert.equal(await b, 499)
  assert.equal((await mcp.fetch(post(call('wait')))).status, 503)
})

test('completed calls release cancellation links on success and failure', async t => {
  const signals: AbortSignal[] = []
  const mcp = defineMcp({
    name: 'release', http,
    tools: {
      read: { execute: (_, { signal }) => { signals.push(signal); return 'ok' } },
      fail: { execute: (_, { signal }) => { signals.push(signal); throw new Error('fail') } },
    },
  })
  t.after(() => mcp.close())
  await mcp.call('read')
  await assert.rejects(mcp.call('fail'))
  const parent = new AbortController()
  const request = post(call('read'), parent.signal)
  const parsed = await request.json()
  const initial = getEventListeners(request.signal, 'abort').length
  for (const message of [parsed, call('fail'), call('read', { extra: 1 }), [parsed, call('fail')]]) {
    const response = await mcp.fetchParsed(request, message)
    await response.text()
    assert.equal(getEventListeners(request.signal, 'abort').length, initial)
  }
  assert.equal(signals.length, 6)
  assert.equal(new Set(signals).size, signals.length)
  const aborted = signals.map(signal => signal.aborted)
  parent.abort()
  await mcp.close()
  assert.deepEqual(signals.map(signal => signal.aborted), aborted)
})

test('a JSON batch forwards the original client abort to all running tools', async t => {
  const started = Promise.withResolvers<void>()
  const client = new AbortController()
  const signals: AbortSignal[] = []
  const mcp = defineMcp({
    name: 'abort-batch', http,
    tools: { wait: { execute: (_, { signal }) => {
      signals.push(signal)
      if (signals.length === 2) started.resolve()
      return new Promise(resolve => signal.addEventListener('abort', () => resolve('cancelled'), { once: true }))
    } } },
  })
  t.after(() => mcp.close())
  const batch = [1, 2].map(id => ({ ...call('wait'), id }))
  const request = post(batch, client.signal)
  const pending = mcp.fetch(request)
  await started.promise
  client.abort()
  const result = await (await pending).json()
  assert.equal(result.length, 2)
  for (const signal of signals) assert.equal(signal.reason, client.signal.reason)
  assert.equal(getEventListeners(request.signal, 'abort').length, 0)
})

test('invalid envelopes and incompatible headers never reach the tool', async t => {
  let calls = 0
  const mcp = defineMcp({ name: 'strict', http, tools: { read: () => ++calls } })
  t.after(() => mcp.close())
  const body = call('read')
  for (const invalid of [
    { ...body, id: null }, { ...body, id: 1.5 }, { ...body, extra: true },
    { ...body, jsonrpc: '1.0' }, { ...body, params: { name: 'read', _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } } },
  ]) {
    const response = await mcp.fetch(post(invalid))
    assert.equal(response.status, 400)
    await response.body?.cancel()
  }
  for (const [key, value, status] of [
    ['mcp-protocol-version', '2026-07-28', 400], ['mcp-protocol-version', 'unknown', 400],
    ['accept', 'text/plain', 406], ['content-length', String(4 * 1024 * 1024 + 1), 413],
    ['origin', 'https://other.example', 403], ['content-type', 'text/plain', 415],
  ] as const) {
    const request = post(body)
    request.headers.set(key, value)
    const response = await mcp.fetch(request)
    assert.equal(response.status, status)
    await response.body?.cancel()
  }
  assert.equal(calls, 0)
})

test('legacy streams send a single event without registering unrelated tools and cancel on disconnect', async t => {
  const registrations = t.mock.method(McpServer.prototype, 'registerTool')
  const started = Promise.withResolvers<void>()
  const stopped = Promise.withResolvers<void>()
  const mcp = defineMcp({
    name: 'stream',
    tools: {
      read: () => ({ note: 'hello\nworld' }),
      wait: { execute: (_, { signal }) => {
        started.resolve()
        signal.addEventListener('abort', () => stopped.resolve(), { once: true })
        return stopped.promise
      } },
    },
  })
  t.after(() => mcp.close())
  const stream = (name: string) => {
    const request = post(call(name))
    request.headers.set('accept', 'application/json, text/event-stream')
    request.headers.set('mcp-protocol-version', '2025-11-25')
    return mcp.fetch(request)
  }
  const response = await stream('read')
  assert.equal(response.headers.get('content-type'), 'text/event-stream')
  assert.equal(response.headers.get('cache-control'), 'no-cache, no-transform')
  const event = await response.text()
  assert.match(event, /^event: message\ndata: [^\n]+\n\n$/)
  assert.deepEqual(JSON.parse(event.split('data: ')[1]!).result.structuredContent, { note: 'hello\nworld' })
  const pending = await stream('wait')
  await started.promise
  await pending.body!.cancel()
  await stopped.promise
  assert.equal(registrations.mock.callCount(), 0)
})

test('the byte limit applies to chunked uploads and UTF-8 split between chunks', async t => {
  const mcp = defineMcp({ name: 'chunks', http, tools: { read: () => 'ok' } })
  t.after(() => mcp.close())
  const send = (chunks: Uint8Array[]) => {
    const init = {
      method: 'POST', duplex: 'half', headers: { 'content-type': 'application/json' },
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of chunks) controller.enqueue(chunk)
          controller.close()
        },
      }),
    }
    return mcp.fetch(new Request('https://test.example/mcp', init))
  }
  const bytes = new TextEncoder().encode(JSON.stringify(call('read')))
  const split = bytes.indexOf(0xf0) + 1
  const padding = new Uint8Array(4 * 1024 * 1024 - bytes.byteLength).fill(32)
  const chunks = [bytes.subarray(0, split), bytes.subarray(split), padding]
  const response = await send(chunks)
  assert.equal((await response.json()).id, call('read').id)
  assert.equal((await send([...chunks, new Uint8Array([32])])).status, 413)
  const bytewise = Array.from(bytes, byte => Uint8Array.of(byte))
  const splitMessage = await send([new Uint8Array(), ...bytewise, ...Array<Uint8Array>(8192).fill(Uint8Array.of(32))])
  assert.equal((await splitMessage.json()).id, call('read').id)
})

test('an idle SSE reader only buffers one keepalive and resumes on demand', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const done = Promise.withResolvers<string>()
  const mcp = defineMcp({ name: 'slow', tools: { wait: () => done.promise } })
  t.after(() => mcp.close())
  const request = post(call('wait'))
  request.headers.set('accept', 'application/json, text/event-stream')
  const response = await mcp.fetch(request)
  const reader = response.body!.getReader()
  t.mock.timers.tick(60_000)
  const decoder = new TextDecoder()
  assert.match(decoder.decode((await reader.read()).value), /^: keepalive/)
  done.resolve('ok')
  assert.match(decoder.decode((await reader.read()).value), /^event: message/)
  assert.equal((await reader.read()).done, true)
})

test('modern calls keep the SDK envelope, header checks and error projection', async t => {
  const registrations = t.mock.method(McpServer.prototype, 'registerTool')
  const version = '2026-07-28'
  const info = { name: 'modern', version: '1.2.3' }
  let runs = 0
  const mcp = defineMcp({
    ...info, http,
    tools: {
      read: { input: { n: z.number() }, execute: ({ n }) => { runs++; return { n } } },
      record: { input: { n: z.number() }, execute: () => ({ ['__proto__']: 42 }) },
      routed: { input: { n: z.string().meta({ 'x-mcp-header': 'tenant' }) }, execute: () => ++runs },
    },
  })
  t.after(() => mcp.close())
  const request = (name = 'read', n: unknown = 0, extra = {}) => {
    const message = call(name, { n })
    const req = post({ ...message, params: { ...message.params, _meta: {
      'io.modelcontextprotocol/protocolVersion': version,
      'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' },
      'io.modelcontextprotocol/clientCapabilities': {}, ...extra,
    } } })
    req.headers.set('mcp-protocol-version', version)
    req.headers.set('mcp-method', 'tools/call')
    req.headers.set('mcp-name', name)
    return req
  }
  const ok = await mcp.fetch(request())
  assert.equal(ok.status, 200)
  assert.deepEqual((await ok.json()).result, {
    content: [{ type: 'text', text: '{"n":0}' }], structuredContent: { n: 0 },
    resultType: 'complete', _meta: { 'io.modelcontextprotocol/serverInfo': info },
  })
  const bad = await mcp.fetch(request('read', 'private'))
  const record = await (await mcp.fetch(request('record'))).json()
  assert.deepEqual(record.result.structuredContent, { ['__proto__']: 42 })
  const badResult = (await bad.json()).result
  assert.equal(badResult.isError, true)
  assert.equal(registrations.mock.callCount(), 0)
  const withMeta = await mcp.fetch(request('read', 'private', { progressToken: 1 }))
  assert.deepEqual((await withMeta.json()).result, badResult)
  for (const key of ['mcp-method', 'mcp-name', 'mcp-protocol-version']) {
    for (const value of [undefined, 'wrong']) {
      const req = request()
      if (value) req.headers.set(key, value)
      else req.headers.delete(key)
      const res = await mcp.fetch(req)
      assert.equal(res.status, 400)
      await res.body?.cancel()
    }
  }
  const routed = request('routed', 'abc')
  assert.equal((await mcp.fetch(routed.clone())).status, 400)
  assert.equal(runs, 1)
  routed.headers.set('mcp-param-tenant', 'abc')
  assert.equal((await mcp.fetch(routed)).status, 200)
  assert.equal(runs, 2)
})

test('fetchParsed works with a consumed request and keeps the origin, auth, scope and byte gates', async t => {
  let calls = 0
  const mcp = defineMcp({
    name: 'middleware', http,
    auth: bearer(id => ({ user: { id }, scopes: [id] })),
    tools: { write: { scopes: ['write'], execute: (_, ctx) => ({
      id: ctx.user.id, header: ctx.request.headers.get('x-original'), count: ++calls,
    }) } },
  })
  t.after(() => mcp.close())
  const { fetchParsed } = mcp
  const body = call('write')
  const req = post(body)
  req.headers.set('x-original', 'retained')
  const parsed = await req.json()
  assert.equal((await fetchParsed(req, parsed)).status, 401)
  req.headers.set('authorization', 'Bearer read')
  const denied = await fetchParsed(req, parsed)
  assert.equal(denied.status, 403)
  assert.match(denied.headers.get('www-authenticate')!, /write/)
  req.headers.set('authorization', 'Bearer write')
  req.headers.set('origin', 'https://wrong.example')
  assert.equal((await fetchParsed(req, parsed)).status, 403)
  req.headers.delete('origin')
  assert.equal((await fetchParsed(req, call('write', { value: '💡'.repeat(1024 * 1024) }))).status, 413)
  assert.equal((await fetchParsed(req, { invalid: 1n })).status, 400)
  assert.equal((await fetchParsed(req, undefined)).status, 400)
  assert.equal(calls, 0)
  const success = await fetchParsed(req, parsed)
  assert.match(success.headers.get('cache-control')!, /no-store/)
  assert.deepEqual((await success.json()).result.structuredContent, { id: 'write', header: 'retained', count: 1 })
  const batch = await fetchParsed(req, [parsed])
  assert.equal((await batch.json())[0].result.structuredContent.count, 2)
  await mcp.close()
  assert.equal((await fetchParsed(req, parsed)).status, 503)
})

test('SDK batches register only referenced tools, preserve discovery and challenge before execution', async t => {
  const registrations = t.mock.method(McpServer.prototype, 'registerTool')
  let writes = 0
  const mcp = defineMcp({
    name: 'batch', http,
    auth: bearer(id => ({ user: { id }, scopes: [id] })),
    tools: {
      a: () => 'a', b: () => 'b', c: () => 'c',
      save: { scopes: ['write'], execute: () => ++writes },
    },
  })
  t.after(() => mcp.close())
  const list = { jsonrpc: '2.0', id: 0, method: 'tools/list' }
  const send = (messages: unknown[], scope: string) => {
    const req = post(messages)
    req.headers.set('authorization', 'Bearer ' + scope)
    return mcp.fetch(req)
  }
  const messages = [list, { ...call('a'), id: 1 }, { ...call('a'), id: 2 }, { ...call('save'), id: 3 }]
  const denied = await send(messages, 'read')
  assert.equal(denied.status, 403)
  assert.equal(writes, 0)
  assert.equal(registrations.mock.callCount(), 2)
  registrations.mock.resetCalls()
  const results = await (await send(messages, 'write')).json()
  const names = (data: { result: { tools: { name: string }[] } }) => data.result.tools.map(tool => tool.name)
  assert.deepEqual(names(results[0]), ['a', 'b', 'c', 'save'])
  assert.equal(results[1].result.content[0].text, 'a')
  assert.equal(results[2].result.content[0].text, 'a')
  assert.equal(results[3].result.content[0].text, '1')
  assert.equal(registrations.mock.callCount(), 2)
  const filtered = await (await send([list], 'read')).json()
  assert.deepEqual(names(filtered[0]), ['a', 'b', 'c'])
  assert.equal(registrations.mock.callCount(), 2)
})

test('ordinary legacy handshakes and discovery agree with the full SDK', async t => {
  const tools = {
    check: { input: { n: z.number().default(0) }, annotations: { readOnlyHint: true }, execute: () => true },
    another: () => 'yes',
  }
  const service = { name: 'stateless', version: '2', tools, http }
  const direct = defineMcp(service)
  const sdk = defineMcp({ ...service, auth: bearer(() => ({ user: { id: 'test' } })) })
  t.after(() => Promise.all([direct.close(), sdk.close()]))
  for (const protocolVersion of ['2025-03-26', '2025-06-18', '2025-11-25']) {
    assert.ok(SUPPORTED_PROTOCOL_VERSIONS.includes(protocolVersion))
    for (const message of [
      { id: 1, method: 'initialize', params: { protocolVersion, capabilities: {}, clientInfo: { name: 'app', version: '1' } } },
      { method: 'notifications/initialized' },
      { id: 'list', method: 'tools/list', params: {} },
      { id: 0, method: 'ping' },
    ]) {
      const request = post({ jsonrpc: '2.0', ...message })
      request.headers.set('mcp-protocol-version', protocolVersion)
      request.headers.set('authorization', 'Bearer test')
      const actual = await direct.fetch(request)
      // Extra metadata deliberately selects the SDK's full protocol handler.
      const withMeta = post({ jsonrpc: '2.0', ...message, params: { ...message.params, _meta: {} } })
      withMeta.headers.set('mcp-protocol-version', protocolVersion)
      withMeta.headers.set('authorization', 'Bearer test')
      const expected = await sdk.fetch(withMeta)
      assert.equal(actual.status, expected.status)
      if (actual.status === 202) assert.equal(await actual.text(), '')
      else assert.deepEqual(await actual.json(), await expected.json())
    }
  }
})

test('Zod Mini objects and field maps keep validation, discovery and inference', async t => {
  const fields = { n: mini.number().check(mini.minimum(1)) }
  const mcp = defineMcp({
    name: 'small', http,
    tools: {
      raw: { input: fields, execute: ({ n }) => n.toFixed() },
      object: { input: mini.strictObject(fields), execute: ({ n }) => n + 1 },
    },
  })
  t.after(() => mcp.close())
  const local: string = await mcp.call('raw', { n: 2 })
  assert.equal(local, '2')
  const obj: number = await mcp.call('object', { n: 3 })
  assert.equal(obj, 4)
  await assert.rejects(mcp.call('raw', { n: 0 }))
  const list = await (await mcp.fetch(post({ jsonrpc: '2.0', method: 'tools/list', id: 1 }))).json()
  for (const tool of list.result.tools) {
    assert.equal(tool.inputSchema.properties.n.minimum, 1)
    const request = call(tool.name, { n: 0 })
    const decoded = await (await mcp.fetch(post(request))).json()
    assert.equal(decoded.result.isError, true)
    assert.deepEqual(decoded, (await (await mcp.fetch(post([request]))).json())[0])
  }
})

test('a cancelled modern request returns 499 even while the tool is waiting', async t => {
  const started = Promise.withResolvers<AbortSignal>()
  const finish = Promise.withResolvers<void>()
  const mcp = defineMcp({ name: 'cancel', tools: { wait: { execute: (_, { signal }) => {
    started.resolve(signal)
    return finish.promise
  } } } })
  t.after(() => { finish.resolve(); return mcp.close() })
  const controller = new AbortController()
  const version = '2026-07-28'
  const message = call('wait')
  const request = post({ ...message, params: { ...message.params, _meta: {
    'io.modelcontextprotocol/protocolVersion': version,
    'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' },
    'io.modelcontextprotocol/clientCapabilities': {},
  } } }, controller.signal)
  request.headers.set('accept', 'application/json, text/event-stream')
  request.headers.set('mcp-protocol-version', version)
  request.headers.set('mcp-method', 'tools/call')
  request.headers.set('mcp-name', 'wait')
  const response = mcp.fetch(request)
  const signal = await started.promise
  controller.abort()
  assert.equal(signal.aborted, true)
  assert.equal((await response).status, 499)
})
