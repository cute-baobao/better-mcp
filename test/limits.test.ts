import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import type { CallToolResult } from '@modelcontextprotocol/server'
import { defineMcp, ToolError, type McpHttpHandler } from '@redbao/better-mcp'
import { bearer } from '@redbao/better-mcp/auth'
import { textOf } from './assertions.ts'
import { limited, sample, summary } from './fixtures/limited.ts'

const http = { responseMode: 'json' } as const
let id = 0
function post(mcp: McpHttpHandler, name: string, sdk = false, init: RequestInit = {}) {
  const params = { name, arguments: {}, ...(sdk && { _meta: { progressToken: ++id } }) }
  return mcp.fetch(new Request('http://localhost/mcp', {
    ...init, method: 'POST',
    headers: { accept: 'application/json, text/event-stream', 'content-type': 'application/json', ...init.headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params }),
  }))
}

async function read(response: Response): Promise<CallToolResult> {
  assert.equal(response.status, 200)
  const data = await response.text()
  const message = JSON.parse(data.split('data: ')[1] ?? data)
  assert.ok(message.result, data)
  return message.result
}

function publicError(result: CallToolResult, code: string) {
  assert.equal(result.isError, true)
  assert.deepEqual(result.content, [{ type: 'text', text: code }])
  assert.equal(result.structuredContent, undefined)
}

test('limits reject invalid options at registration, with the tool name', () => {
  for (const option of [
    { timeout: -1 }, { timeout: 2 ** 31 }, { concurrency: 0 }, { concurrency: 1.5 },
    { output: { maxBytes: Infinity } }, { output: { maxBytes: 0 } }, { output: { maxBytes: 5, text: 3 } },
  ]) {
    const bad = { ...option, execute: () => 'no' }
    // @ts-expect-error check invalid JavaScript configuration
    assert.throws(() => defineMcp({ name: 'options', tools: { bad } }), /Cannot register "bad"/)
  }
})

test('a controlled timeout includes context work and holds capacity until actual settlement', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const cleared = t.mock.method(globalThis, 'clearTimeout')
  const gate = Promise.withResolvers<void>()
  let aborts = 0
  let executed = 0
  const mcp = defineMcp({
    name: 'clock',
    context: async ({ signal }) => {
      signal.addEventListener('abort', () => { aborts++ }, { once: true })
      await gate.promise
      return {}
    },
    tools: { run: { timeout: 20, concurrency: 1, execute: () => ++executed } },
  })
  t.after(() => { gate.resolve(); return mcp.close() })
  const timed = assert.rejects(mcp.call('run'), (e: unknown) =>
    e instanceof ToolError && e.code === 'TOOL_TIMEOUT' && e.message === e.code)
  await setImmediate()
  t.mock.timers.tick(19)
  assert.equal(aborts, 0)
  t.mock.timers.tick(1)
  await timed
  await assert.rejects(mcp.call('run'), { code: 'TOOL_BUSY' })
  gate.resolve()
  await setImmediate()
  assert.equal(executed, 0)
  assert.equal(await mcp.call('run'), 1)
  t.mock.timers.tick(200)
  assert.equal(aborts, 1)
  assert.equal(cleared.mock.callCount(), 2)
})

for (const cause of ['client', 'shutdown']) {
  test(cause + ' cancels the child once and clears the deadline', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const cleared = t.mock.method(globalThis, 'clearTimeout')
    let aborts = 0
    const started = Promise.withResolvers<void>()
    const mcp = defineMcp({ name: 'abort', http, tools: { wait: {
      timeout: 1000, concurrency: 1,
      execute: (_, { signal }) => new Promise(resolve => {
        signal.addEventListener('abort', () => { aborts++; resolve('late') })
        started.resolve()
      }),
    } } })
    t.after(() => mcp.close())
    const ctrl = new AbortController()
    const pending = post(mcp, 'wait', false, { signal: ctrl.signal })
    await started.promise
    if (cause === 'client') ctrl.abort()
    else await mcp.close()
    assert.equal((await pending).status, 499)
    await setImmediate()
    t.mock.timers.tick(2000)
    assert.equal(aborts, 1)
    assert.equal(cleared.mock.callCount(), 1)
  })
}

for (const mode of ['local', 'json', 'sdk', 'stdio'] as const) {
  test(mode + ' keeps 3 active, refuses 17, isolates slow work and enforces result bytes', async t => {
    const mcp = limited()
    const client = new Client({ name: 'limits', version: '1' }, { versionNegotiation: { mode: 'legacy' } })
    t.after(async () => { await mcp.close(); await client.close() })
    if (mode === 'stdio') await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL('./fixtures/limited-stdio.ts', import.meta.url))], stderr: 'pipe',
    }))
    type Name = Parameters<typeof mcp.call>[0]
    const wire = (name: Name) => mode === 'stdio'
      ? client.callTool({ name, arguments: {} })
      : post(mcp, name, mode === 'sdk').then(read)
    async function ok(name: Name) {
      if (mode === 'local') return mcp.call(name)
      const result = await wire(name)
      assert.ok(!result.isError, JSON.stringify(result))
      return result.structuredContent ?? textOf(result)
    }
    async function error(name: Name, code: string) {
      if (mode === 'local') await assert.rejects(mcp.call(name), { name: 'ToolError', code })
      else publicError(await wire(name), code)
    }
    const blocked = [ok('block'), ok('block'), ok('block')]
    let stats
    for (let i = 0; i < 100; i++) {
      stats = await ok('stats')
      if (typeof stats === 'object' && 'active' in stats && stats.active === 3) break
      await setImmediate()
    }
    assert.deepEqual(stats, { active: 3, peak: 3, starts: 3, aborts: 0 })
    await Promise.all(Array.from({ length: 17 }, () => error('block', 'TOOL_BUSY')))
    await error('slow', 'TOOL_TIMEOUT')
    await error('slow', 'TOOL_BUSY')
    assert.deepEqual(await ok('stats'), { active: 3, peak: 3, starts: 3, aborts: 1 })
    assert.deepEqual(await ok('mapped'), { value: 42, via: mode === 'local' || mode === 'stdio' ? 'direct' : 'http' })
    await error('expanded', 'RESULT_TOO_LARGE')
    assert.deepEqual(await ok('fits'), sample)
    if (mode !== 'local') assert.equal(textOf(await wire('fits')), summary)
    await error('big', 'RESULT_TOO_LARGE')
    assert.equal(await ok('release'), 'released')
    assert.deepEqual(await Promise.all(blocked), ['done', 'done', 'done'])
    assert.equal(await ok('slow'), 'ok')
    assert.equal(await ok('block'), 'done')
    assert.deepEqual(await ok('stats'), { active: 0, peak: 3, starts: 4, aborts: 1 })
  })
}

test('UTF-8 budgets include escaped text, optional summaries and structured content exactly once', async () => {
  for (const value of ['a"中🔥', [1, '中文'], { key: '文本' }, { x: 'a\\b' }]) {
    for (const text of [undefined, '摘要']) {
      const expected = {
        content: [{ type: 'text', text: text ?? (typeof value === 'string' ? value : JSON.stringify(value)) }],
        ...(typeof value === 'object' && { structuredContent: Array.isArray(value) ? { items: value } : value }),
      }
      const bytes = Buffer.byteLength(JSON.stringify(expected))
      for (const delta of [-1, 0, 1]) {
        let summaries = 0
        const output = { maxBytes: bytes + delta, ...(text && { text: () => { summaries++; return text } }) }
        const mcp = defineMcp({ name: 'bytes', http, tools: { read: { output, execute: () => value } } })
        try {
          if (delta < 0) await assert.rejects(mcp.call('read'), { code: 'RESULT_TOO_LARGE' })
          else assert.equal(await mcp.call('read'), value)
          for (const sdk of [false, true]) {
            const result = await read(await post(mcp, 'read', sdk))
            if (delta < 0) publicError(result, 'RESULT_TOO_LARGE')
            else assert.deepEqual(result, expected)
          }
          assert.equal(summaries, text ? 3 : 0)
        } finally { await mcp.close() }
      }
    }
  }
})

test('unauthorized requests skip context and execution, failures release the slot and hide details', async t => {
  let started = 0
  let writes = 0
  const mcp = defineMcp({
    name: 'restricted', http, auth: bearer(token => ({ user: {}, scopes: [token] })),
    context: () => ({ id: ++started }),
    tools: { save: {
      timeout: 200, concurrency: 1, scopes: ['write'],
      execute: () => { writes++; throw new Error('private-input') },
    } },
  })
  t.after(() => mcp.close())
  for (const sdk of [false, true]) {
    assert.equal((await post(mcp, 'save', sdk)).status, 401)
    assert.equal((await post(mcp, 'save', sdk, { headers: { authorization: 'Bearer read' } })).status, 403)
  }
  assert.deepEqual([started, writes], [0, 0])
  for (const sdk of [false, true]) {
    const data = await read(await post(mcp, 'save', sdk, { headers: { authorization: 'Bearer write' } }))
    publicError(data, 'Tool "save" failed')
  }
  assert.deepEqual([started, writes], [2, 2])
})

test('separate instances get their own budget while local and HTTP share one', async t => {
  const entered = Promise.withResolvers<void>()
  const gate = Promise.withResolvers<void>()
  const work = { concurrency: 1, execute: async () => {
    entered.resolve()
    await gate.promise
    return 'completed'
  } }
  const one = defineMcp({ name: 'one', http, tools: { work } })
  const two = defineMcp({ name: 'two', http, tools: { work } })
  t.after(async () => { gate.resolve(); await one.close(); await two.close() })
  const pending = one.call('work')
  await entered.promise
  publicError(await read(await post(one, 'work')), 'TOOL_BUSY')
  const other = two.call('work')
  gate.resolve()
  assert.deepEqual(await Promise.all([pending, other]), ['completed', 'completed'])
})

test('a late failure after a timeout never leaks or releases a second invocation', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const first = Promise.withResolvers<void>()
  const second = Promise.withResolvers<void>()
  let starts = 0
  const mcp = defineMcp({ name: 'reject', http, tools: { limited: {
    timeout: 20, concurrency: 1, execute: () => ++starts === 1 ? first.promise : second.promise,
  } } })
  t.after(() => { first.resolve(); second.resolve(); return mcp.close() })
  const call = post(mcp, 'limited')
  await setImmediate()
  t.mock.timers.tick(20)
  publicError(await read(await call), 'TOOL_TIMEOUT')
  first.reject(new Error('private-details'))
  await setImmediate()
  const next = mcp.call('limited')
  await setImmediate()
  await assert.rejects(mcp.call('limited'), { code: 'TOOL_BUSY' })
  assert.equal(starts, 2)
  second.resolve()
  await next
})

test('result summaries run once, without repeating user serialization or exposing arbitrary errors', async t => {
  let count = 0
  const out = { toJSON() { count++; return { key: 'ok' } } }
  const mcp = defineMcp({ name: 'once', http, tools: {
    read: { output: { maxBytes: 256 }, execute: () => out },
    error: { output: { maxBytes: 128, text: () => { throw new Error('private-input') } }, execute: () => 1 },
  } })
  t.after(() => mcp.close())
  assert.equal(await mcp.call('read'), out)
  for (const sdk of [false, true]) {
    assert.deepEqual((await read(await post(mcp, 'read', sdk))).structuredContent, { key: 'ok' })
    publicError(await read(await post(mcp, 'error', sdk)), 'Tool "error" failed')
  }
  assert.equal(count, 3)
})
