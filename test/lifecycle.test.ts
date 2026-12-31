import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { Agent, request } from 'node:http'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { defineMcp } from '@redbao/better-mcp'

const http = { responseMode: 'json' } as const
const endpoint = 'http://localhost/mcp'
const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }
const call = (name: string, args = {}) => ({
  jsonrpc: '2.0', id: '📝', method: 'tools/call', params: { name, arguments: args },
})

for (const mode of ['json', 'sse']) {
  test(mode + ' stops waiting for a non-cooperative tool on client abort', { timeout: 1000 }, async t => {
    const started = Promise.withResolvers<AbortSignal>()
    const finish = Promise.withResolvers<void>()
    let serialized = 0
    const mcp = defineMcp({
      name: 'cancel', ...(mode === 'json' && { http }),
      tools: { slow: { execute: async (_, { signal }) => {
        started.resolve(signal)
        await finish.promise
        return { toJSON() { serialized++; return {} } }
      } } },
    })
    t.after(() => { finish.resolve(); return mcp.close() })
    const controller = new AbortController()
    const req = new Request(endpoint, {
      method: 'POST', headers, body: JSON.stringify(call('slow')), signal: controller.signal,
    })
    const pending = mcp.fetch(req)
    const signal = await started.promise
    controller.abort()
    assert.equal(signal.aborted, true)
    const guard = setTimeout(finish.resolve, 500)
    const response = await pending
    clearTimeout(guard)
    assert.equal(response.status, mode === 'json' ? 499 : 200)
    assert.equal(await response.text(), '')
    finish.resolve()
    await setImmediate()
    assert.equal(serialized, 0)
    assert.equal(getEventListeners(req.signal, 'abort').length, 0)
  })
}

const limit = 4 * 1024 * 1024
test('413 cancels the unread source once even when upstream cleanup rejects', async t => {
  let calls = 0
  const mcp = defineMcp({ name: 'limit', http, tools: { read: () => ++calls } })
  t.after(() => mcp.close())
  for (const known of [true, false]) {
    let cancelled = 0
    const body = new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array(limit + 1)) },
      cancel() { cancelled++; throw new Error('source closed') },
    })
    const init = { method: 'POST', duplex: 'half', headers: {
      ...headers, ...(known && { 'content-length': String(limit + 1) }),
    }, body }
    const response = await mcp.fetch(new Request(endpoint, init))
    assert.equal(response.status, 413)
    assert.equal(cancelled, 1)
    assert.equal(body.locked, false)
    await response.text()
  }
  assert.equal(calls, 0)
})

test('Node drains oversized uploads without losing the response or the next request', async t => {
  let calls = 0
  const mcp = defineMcp({ name: 'node', http, tools: { read: () => ++calls } })
  const agent = new Agent({ keepAlive: true, maxSockets: 1 })
  t.after(() => { agent.destroy(); return mcp.close() })
  await mcp.listen(0)
  const data = Buffer.from(JSON.stringify(call('read')))
  const split = data.indexOf('📝') + 1
  const send = (chunks: Buffer[], known = false) => new Promise<number | undefined>((resolve, reject) => {
    const req = request(mcp.url!, { agent, method: 'POST', headers: {
      ...headers, ...(known && { 'content-length': String(chunks.reduce((n, c) => n + c.length, 0)) }),
    } }, res => {
      res.on('error', reject)
      res.on('end', () => resolve(res.statusCode))
      res.resume()
    })
    req.on('error', reject)
    for (const chunk of chunks) req.write(chunk)
    req.end()
  })
  const chunks = [data.subarray(0, split), data.subarray(split), Buffer.alloc(limit - data.length, 32)]
  assert.equal(await send(chunks), 200)
  for (const known of [false, true]) assert.equal(await send([...chunks, Buffer.of(32)], known), 413)
  assert.equal(await send([Buffer.from('{')]), 400)
  assert.equal(calls, 1)
  assert.equal(await send([data]), 200)
  assert.equal(calls, 2)
})

test('100 rounds of completion, errors, cancellation and shutdown leave no active links or heartbeats', async t => {
  const intervals = t.mock.method(globalThis, 'setInterval')
  const cleared = t.mock.method(globalThis, 'clearInterval')
  let active = 0
  for (let i = 0; i < 100; i++) {
    const mcp = defineMcp({ name: 'cycles', tools: {
      read: () => 1,
      fail: () => { throw new Error('failure') },
      wait: { execute: async (_, { signal }) => {
        active++
        try {
          await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
        } finally { active-- }
      } },
    } })
    for (const [msg, action] of [
      [call('read'), 'success'], [call('read', { extra: 1 }), 'invalid'], [call('fail'), 'throw'],
      [call('wait'), 'abort'], [call('wait'), 'shutdown'],
    ] as const) {
      const controller = new AbortController()
      const req = new Request(endpoint, { method: 'POST', headers, signal: controller.signal })
      const before = getEventListeners(req.signal, 'abort').length
      const res = await mcp.fetchParsed(req, msg)
      if (action === 'abort' || action === 'shutdown') {
        await setImmediate()
        assert.equal(active, 1)
        if (action === 'abort') controller.abort()
        else await mcp.close()
      }
      const text = await res.text()
      if (action === 'invalid' || action === 'throw') assert.match(text, /"isError":true/)
      if (action === 'success') assert.match(text, /"text":"1"/)
      assert.equal(getEventListeners(req.signal, 'abort').length, before)
      assert.equal(active, 0)
    }
  }
  const timers = intervals.mock.calls.map(call => call.result)
  assert.equal(timers.length, 500)
  assert.deepEqual(cleared.mock.calls.map(call => call.arguments[0]), timers)
})
