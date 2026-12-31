import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { z } from 'zod'
import {
  defineMcp, defineMiddleware, defineTool, ToolError, type McpHttpHandler, type Next,
} from '@redbao/better-mcp'
import { bearer } from '@redbao/better-mcp/auth'
import { audit, rateLimit, trace, type AuditEvent } from '@redbao/better-mcp/middleware'

const http = { responseMode: 'json' } as const
function post(mcp: McpHttpHandler, token: string, name?: string, i = 0, signal?: AbortSignal) {
  const params = name ? { name, arguments: { i }, ...(i % 2 && { _meta: { progressToken: i } }) } : {}
  return mcp.fetch(new Request('http://localhost/mcp', {
    method: 'POST',
    headers: {
      accept: 'application/json, text/event-stream', 'content-type': 'application/json',
      ...(token && { authorization: 'Bearer ' + token }), cookie: 'fixture-private-cookie',
      'x-request-id': 'fixture-private-header-' + i,
    },
    ...(signal && { signal }),
    body: JSON.stringify({ jsonrpc: '2.0', id: i, method: name ? 'tools/call' : 'tools/list', params }),
  }))
}

test('global and tool layers wrap execution once, including exceptions and shorthand tools', async t => {
  const records: string[] = []
  const record = (key: string) => defineMiddleware({
    async handle(ctx, next) {
      assert.ok(Object.isFrozen(ctx))
      assert.ok(Object.isFrozen(ctx.locals))
      records.push('in ' + key)
      try { await next() }
      finally { records.push('out ' + key) }
    },
  })
  const run = defineTool({
    middleware: [record('tool')],
    input: { fail: z.boolean() },
    execute: ({ fail }) => {
      records.push('run')
      if (fail) throw new Error('private')
      return 42
    },
  })
  const mcp = defineMcp({ name: 'order', middleware: [record('app')], tools: {
    run, plain: () => 3,
  } })
  t.after(() => mcp.close())
  const order = ['in app', 'in tool', 'run', 'out tool', 'out app']
  assert.equal(await mcp.call('run', { fail: false }), 42)
  assert.deepEqual(records.splice(0), order)
  await assert.rejects(mcp.call('run', { fail: true }), /private/)
  assert.deepEqual(records.splice(0), order)
  assert.equal(await mcp.call('plain'), 3)
  assert.deepEqual(records, ['in app', 'out app'])
})

test('by default each hook gets a metadata snapshot and only the caller gets the result', async t => {
  const seen: string[] = []
  const outer = defineMiddleware({
    extend(ctx) {
      assert.deepEqual(ctx.locals, { locale: 'en' })
      seen.push(ctx.invocationId)
      return { greeting: 'Hello' }
    },
    async handle(ctx, next) {
      assert.deepEqual(Object.keys(ctx).sort(), ['authenticated', 'invocationId', 'locals', 'scopes', 'signal', 'tool'])
      assert.equal(ctx.authenticated, false)
      assert.deepEqual(ctx.scopes, [])
      assert.deepEqual(ctx.locals, { locale: 'en', greeting: 'Hello' })
      seen.push(ctx.invocationId)
      assert.equal(await next(), undefined)
      assert.deepEqual(ctx.locals, { locale: 'en', greeting: 'Hello' })
    },
  })
  const inner = defineMiddleware({
    extend(ctx) {
      assert.equal(ctx.locals.greeting, 'Hello')
      seen.push(ctx.invocationId)
      return { punctuation: '!' }
    },
  })
  const mcp = defineMcp({
    name: 'greetings', context: () => ({ locale: 'en' }), middleware: [outer],
    tools: {
      greet: {
        middleware: [inner], input: { name: z.string().min(1) },
        execute: ({ name }, ctx) => {
          assert.equal(ctx.locale, 'en')
          assert.ok(!('locals' in ctx))
          return ctx.greeting + ' ' + name + ctx.punctuation
        },
      },
    },
  })
  t.after(() => mcp.close())
  await assert.rejects(mcp.call('greet', { name: '' }))
  assert.deepEqual(seen, [])
  assert.equal(await mcp.call('greet', { name: 'Ada' }), 'Hello Ada!')
  assert.equal(seen.length, 3)
  assert.equal(new Set(seen).size, 1)
})

test('a second, detached or late next cannot repeat a write or free capacity early', async t => {
  let writes = 0
  let late: Next | undefined
  const gate = Promise.withResolvers<void>()
  const started = Promise.withResolvers<void>()
  const mcp = defineMcp({
    name: 'guard', tools: {
      twice: {
        middleware: [defineMiddleware({ async handle(_, next) { await next(); await next() } })],
        execute: () => ++writes,
      },
      late: {
        middleware: [defineMiddleware({ handle(_, next) { late = next } })],
        execute: () => ++writes,
      },
      detached: {
        concurrency: 1, middleware: [defineMiddleware({ handle(_, next) { void next() } })],
        execute: async () => { started.resolve(); await gate.promise; return ++writes },
      },
    },
  })
  t.after(() => { gate.resolve(); return mcp.close() })
  await assert.rejects(mcp.call('twice'), /only be called once/)
  assert.equal(writes, 1)
  await assert.rejects(mcp.call('late'), { code: 'TOOL_REJECTED' })
  assert.ok(late)
  assert.throws(late, /only be called once/)
  assert.equal(writes, 1)
  const first = mcp.call('detached')
  await started.promise
  await setImmediate()
  await assert.rejects(mcp.call('detached'), { code: 'TOOL_BUSY' })
  gate.resolve()
  assert.equal(await first, 2)
})

test('a short circuit releases the slot, while an ignored timeout holds it through cleanup', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const gate = Promise.withResolvers<void>()
  const started = Promise.withResolvers<void>()
  const events: AuditEvent[] = []
  let records = 0
  let runs = 0
  const mcp = defineMcp({
    name: 'policy', middleware: [audit(e => { events.push(e) })],
    tools: { run: {
      concurrency: 1, timeout: 15,
      middleware: [defineMiddleware({
        async handle(_, next) {
          if (++records === 1) return
          if (records === 2) { started.resolve(); await gate.promise }
          await next()
        },
      })],
      execute: () => ++runs,
    } },
  })
  t.after(() => { gate.resolve(); return mcp.close() })
  await assert.rejects(mcp.call('run'), { code: 'TOOL_REJECTED' })
  const second = assert.rejects(mcp.call('run'), { code: 'TOOL_TIMEOUT' })
  await started.promise
  t.mock.timers.tick(15)
  await second
  await assert.rejects(mcp.call('run'), { code: 'TOOL_BUSY' })
  gate.resolve()
  await setImmediate()
  assert.equal(runs, 0)
  assert.equal(await mcp.call('run'), 1)
  assert.deepEqual(events.map(e => e.outcome), ['rejected', 'timeout', 'completed'])
})

test('middleware cannot enlarge verified scopes or substitute the user, signal or request', async t => {
  let writes = 0
  let entries = 0
  const mcp = defineMcp({
    name: 'protected', http,
    auth: bearer(role => ({ user: { id: 'verified' }, scopes: [role] })),
    middleware: [defineMiddleware({ extend(ctx) {
      entries++
      assert.equal(ctx.authenticated, true)
      assert.throws(() => { (ctx.scopes as string[]).push('admin') }, TypeError)
      return { user: { id: 'admin' }, scopes: ['admin'], signal: null, request: null, ok: true }
    } })],
    tools: {
      save: {
        scopes: ['write'], input: { i: z.number() },
        execute: (_, ctx) => {
          assert.equal(ctx.user.id, 'verified')
          assert.deepEqual(ctx.scopes, ['write'])
          assert.ok(ctx.signal instanceof AbortSignal)
          assert.ok(ctx.request instanceof Request)
          assert.ok(ctx.ok)
          return ++writes
        },
      },
    },
  })
  t.after(() => mcp.close())
  for (const name of [undefined, 'save']) assert.equal((await post(mcp, '', name)).status, 401)
  assert.deepEqual((await (await post(mcp, 'read')).json()).result.tools, [])
  for (const i of [0, 1]) assert.equal((await post(mcp, 'read', 'save', i)).status, 403)
  assert.deepEqual([entries, writes], [0, 0])
  const tools = (await (await post(mcp, 'write')).json()).result.tools
  assert.equal(tools[0].name, 'save')
  assert.equal((await (await post(mcp, 'write', 'save')).json()).result.content[0].text, '1')
  // @ts-expect-error protected definitions are HTTP only
  await assert.rejects(mcp.call('save'), /HTTP/)
  // @ts-expect-error protected definitions are HTTP only
  await assert.rejects(mcp.stdio(), /HTTP/)
  assert.deepEqual([entries, writes], [1, 1])
})

test('50 interleaved calls per identity isolate context, traces, snapshots and failure messages', async t => {
  const traces: AuditEvent[] = []
  const observations: unknown[] = []
  const mcp = defineMcp({
    name: 'isolation', http,
    auth: bearer(token => ({ user: { id: token.slice(-1), private: 'fixture-private-profile' }, scopes: ['read'] })),
    context: async ({ request, user }) => {
      await setImmediate()
      return { actor: user.id, key: request.headers.get('x-request-id')!.split('-').at(-1) }
    },
    middleware: [
      trace(),
      audit(event => { traces.push(event) }),
      defineMiddleware({
        extend: async ({ locals, ...meta }) => {
          await setImmediate()
          observations.push([locals, meta])
          return { pair: [locals.actor, locals.key].join('/') }
        },
      }),
    ],
    tools: {
      read: {
        scopes: ['read'], input: { i: z.number() },
        execute: async ({ i }, ctx) => {
          await setImmediate()
          assert.equal(ctx.user.id, ctx.actor)
          assert.equal(ctx.pair, ctx.user.id + '/' + i)
          return { actor: ctx.actor, i, trace: ctx.traceId }
        },
      },
      fail: { input: { i: z.number() }, execute: () => { throw new Error('fixture-private-business') } },
    },
  })
  t.after(() => mcp.close())
  const snapshot = await (await post(mcp, 'fixture-private-A')).text()
  const results = await Promise.all(Array.from({ length: 100 }, async (_, index) => {
    const actor = index % 2 ? 'B' : 'A'
    const i = Math.floor(index / 2)
    const response = await post(mcp, 'fixture-private-' + actor, 'read', i)
    const { result } = await response.json()
    assert.ok(!result.isError)
    assert.equal(result.structuredContent.actor, actor)
    assert.equal(result.structuredContent.i, i)
    return result.structuredContent.trace as string
  }))
  assert.equal(new Set(results).size, 100)
  assert.equal(traces.length, 100)
  assert.deepEqual(new Set(traces.map(e => e.invocationId)), new Set(results))
  assert.ok(traces.every(e => e.authenticated && e.outcome === 'completed'))
  const failure = await (await post(mcp, 'fixture-private-B', 'fail')).text()
  assert.equal(JSON.parse(failure).result.isError, true)
  assert.equal(traces.at(-1)?.outcome, 'failed')
  assert.ok(traces.every(e => Object.isFrozen(e)))
  assert.doesNotMatch(JSON.stringify({ observations, traces, snapshot, failure }), /fixture-private|authorization|cookie/i)
})

test('client cancellation unwinds layers and records only the outcome', async t => {
  const entered = Promise.withResolvers<void>()
  const events: string[] = []
  const mcp = defineMcp({
    name: 'abort', http,
    middleware: [audit(e => { events.push(e.outcome) })],
    tools: { run: {
      input: { i: z.number() },
      middleware: [defineMiddleware({ async handle(_, next) {
        try { await next() } finally { events.push('cleanup') }
      } })],
      execute: (_, { signal }) => new Promise<void>(resolve => {
        signal.addEventListener('abort', () => resolve(), { once: true })
        entered.resolve()
      }),
    } },
  })
  t.after(() => mcp.close())
  const ctrl = new AbortController()
  const response = post(mcp, '', 'run', 0, ctrl.signal)
  await entered.promise
  ctrl.abort()
  assert.equal((await response).status, 499)
  await setImmediate()
  assert.deepEqual(events, ['cleanup', 'cancelled'])
})

test('fixed windows reset without a queue and a failed audit sink cannot cause a retry', async t => {
  const now = t.mock.method(performance, 'now', () => 1000)
  const limit = rateLimit({ limit: 1, windowMs: 10 })
  let writes = 0
  const mcp = defineMcp({
    name: 'rate', middleware: [audit(async () => { throw new Error('offline') })],
    tools: { run: { middleware: [limit], execute: () => ++writes } },
  })
  t.after(() => mcp.close())
  assert.equal(await mcp.call('run'), 1)
  await assert.rejects(mcp.call('run'), e => e instanceof ToolError && e.code === 'TOOL_REJECTED')
  assert.equal(writes, 1)
  now.mock.mockImplementation(() => 1010)
  assert.equal(await mcp.call('run'), 2)
  assert.throws(() => rateLimit({ limit: 0, windowMs: 1 }), /positive integers/)
})

test('invalid layers and field collisions fail before execution', async t => {
  // @ts-expect-error a JavaScript caller supplies a malformed layer
  assert.throws(() => defineMcp({ name: 'invalid', middleware: [{ handle: 'bad' }], tools: {} }))
  // @ts-expect-error at least one of extend or handle is required
  assert.throws(() => defineMcp({ name: 'invalid', tools: { x: { middleware: [{}], execute: () => 0 } } }))
  const layer = defineMiddleware({ extend: () => ({ key: 1 }) })
  let writes = 0
  const mcp = defineMcp({
    name: 'collision', middleware: [layer],
    tools: { run: { middleware: [layer], execute: () => ++writes } },
  })
  t.after(() => mcp.close())
  await assert.rejects(mcp.call('run'), /Duplicate middleware field/)
  assert.equal(writes, 0)
})

test('explicit access reads parsed input and an isolated result, then mappers run inside out', async t => {
  const steps: string[] = []
  let parses = 0
  let executions = 0
  const outer = defineMiddleware({
    access: ['input', 'result'],
    extend(ctx) {
      assert.equal(ctx.input.count, 42)
      assert.ok(!('result' in ctx))
      return { factor: 2 }
    },
    async handle(ctx, next) {
      assert.equal(ctx.input.count, 42)
      assert.equal(ctx.result, undefined)
      assert.equal(ctx.locals.factor, 2)
      assert.ok(!('request' in ctx) && !('user' in ctx))
      assert.ok(!Object.keys(ctx).includes('input'))
      steps.push('before')
      assert.equal(await next(), undefined)
      assert.deepEqual(ctx.result, { value: 84 })
      assert.ok(!Object.hasOwn(JSON.parse(JSON.stringify(ctx)), 'result'))
      steps.push('observed')
    },
    mapResult(value, ctx) {
      assert.deepEqual(value, { value: 84 })
      assert.equal(ctx.input.count, 42)
      assert.equal(ctx.locals.factor, 2)
      assert.ok(!('inner' in ctx.locals))
      steps.push('outer')
      return 'total ' + value.value
    },
  })
  const inner = defineMiddleware({
    extend: () => ({ inner: true }),
    async mapResult(value, ctx) {
      assert.equal(ctx.locals.inner, true)
      assert.ok(!('input' in ctx) && !('result' in ctx))
      assert.equal(typeof value, 'number')
      steps.push('inner')
      await setImmediate()
      return { value: Number(value) * Number(ctx.locals.factor) }
    },
  })
  const server = defineMcp({
    name: 'map', middleware: [outer], tools: {
      count: {
        middleware: [inner],
        input: { count: z.string().default('42').transform(raw => { parses++; return Number(raw) }) },
        execute: ({ count }) => { steps.push('execute'); executions++; return count },
      },
    },
  })
  t.after(() => server.close())
  assert.equal(await server.call('count'), 'total 84')
  assert.deepEqual(steps, ['before', 'execute', 'inner', 'observed', 'outer'])
  assert.deepEqual([parses, executions], [1, 1])
})

test('selected HTTP, user, input and result data stay with one layer of one verified call', async t => {
  const observations: unknown[] = []
  const events: AuditEvent[] = []
  let executions = 0
  const inspect = defineMiddleware({
    access: ['request', 'user', 'input', 'result'],
    async handle(ctx, next) {
      const i = ctx.input.i
      assert.ok(i && typeof i === 'object' && 'n' in i && typeof i.n === 'number')
      const number = i.n
      const owner = number % 2 ? 'B' : 'A'
      assert.equal(ctx.authenticated, true)
      assert.deepEqual(ctx.scopes, ['read'])
      assert.ok(ctx.request instanceof Request)
      assert.equal(ctx.request.method, 'POST')
      assert.equal(ctx.request.url, 'http://localhost/mcp')
      assert.equal(ctx.request.body, null)
      assert.equal(ctx.request.headers.get('x-request-id'), 'fixture-private-header-' + number)
      assert.equal(ctx.request.headers.get('cookie'), 'fixture-private-cookie')
      assert.deepEqual(ctx.user, { profile: { id: owner, info: 'fixture-private-profile' } })
      assert.ok(Object.isFrozen(ctx.input) && Object.isFrozen(ctx.user))
      ctx.request.headers.set('x-request-id', 'changed')
      ctx.user.profile.id = 'changed'
      i.n = -1
      await setImmediate()
      await next()
      assert.deepEqual(ctx.result, { owner, number, secret: 'fixture-private-result' })
      ctx.result.owner = 'changed'
      observations.push(ctx, { ...ctx })
    },
    mapResult(value, ctx) {
      assert.deepEqual(Object.keys(ctx.locals), [])
      assert.ok(value && typeof value === 'object' && 'owner' in value && 'number' in value)
      return { owner: value.owner, number: value.number }
    },
  })
  const metadata = defineMiddleware({ handle(ctx, next) {
    for (const key of ['request', 'user', 'input', 'result']) assert.ok(!(key in ctx))
    return next()
  } })
  const server = defineMcp({
    name: 'protected', http,
    auth: bearer(token => ({
      user: { profile: { id: token.slice(-1), info: 'fixture-private-profile' } },
      scopes: token.startsWith('read-') ? ['read'] : [],
    })),
    middleware: [audit(event => { events.push(event) }), inspect],
    tools: { read: {
      middleware: [metadata], scopes: ['read'],
      input: { i: z.number().nonnegative().transform(n => ({ n })) },
      execute: ({ i }, ctx) => {
        executions++
        assert.equal(ctx.request.headers.get('x-request-id'), 'fixture-private-header-' + i.n)
        return { owner: ctx.user.profile.id, number: i.n, secret: 'fixture-private-result' }
      },
    } },
  })
  t.after(() => server.close())
  assert.equal((await post(server, '', 'read')).status, 401)
  assert.equal((await post(server, 'other', 'read')).status, 403)
  await (await post(server, 'read-A')).text()
  assert.equal((await (await post(server, 'read-A', 'read', -1)).json()).result.isError, true)
  assert.deepEqual([executions, observations.length, events.length], [0, 0, 0])
  await Promise.all(Array.from({ length: 24 }, async (_, number) => {
    const owner = number % 2 ? 'B' : 'A'
    const reply = await (await post(server, 'read-fixture-private-' + owner, 'read', number)).json()
    assert.deepEqual(reply.result.structuredContent, { number, owner })
    assert.deepEqual(JSON.parse(reply.result.content[0].text), { number, owner })
    assert.doesNotMatch(JSON.stringify(reply), /fixture-private/)
  }))
  assert.deepEqual([executions, observations.length, events.length], [24, 48, 24])
  assert.doesNotMatch(JSON.stringify({ observations, events }), /fixture-private|authorization|cookie|secret/i)
})

test('modern HTTP maps a validated call once with either a live or already consumed body', async t => {
  const version = '2026-07-28'
  let executions = 0
  let parses = 0
  const mcp = defineMcp({
    name: 'modern', http,
    tools: {
      add: {
        input: { a: z.string().transform(raw => { parses++; return Number(raw) }), b: z.number().default(18) },
        middleware: [defineMiddleware({
          access: ['input', 'request', 'result', 'user'],
          async handle(ctx, next) {
            assert.deepEqual(ctx.input, { a: 24, b: 18 })
            assert.equal(ctx.request?.headers.get('mcp-name'), 'add')
            assert.equal(ctx.request?.body, null)
            assert.equal(ctx.user, undefined)
            await next()
            assert.equal(ctx.result, 42)
          },
          mapResult: value => ({ total: value }),
        })],
        execute: ({ a, b }) => { executions++; return a + b },
      },
    },
  })
  t.after(() => mcp.close())
  for (const parsed of [false, true]) {
    const request = new Request('http://localhost/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json', accept: 'application/json, text/event-stream',
        'mcp-method': 'tools/call', 'mcp-name': 'add', 'mcp-protocol-version': version,
      },
      body: JSON.stringify({
        jsonrpc: '2.0', id: 1, method: 'tools/call',
        params: {
          name: 'add', arguments: { a: '24' },
          _meta: {
            'io.modelcontextprotocol/protocolVersion': version,
            'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' },
            'io.modelcontextprotocol/clientCapabilities': {},
          },
        },
      }),
    })
    const response = parsed
      ? await mcp.fetchParsed(request, await request.json())
      : await mcp.fetch(request)
    assert.equal(response.status, 200)
    const { result } = await response.json()
    assert.equal(result.resultType, 'complete')
    assert.deepEqual(result.structuredContent, { total: 42 })
    assert.deepEqual(JSON.parse(result.content[0].text), { total: 42 })
  }
  assert.deepEqual([executions, parses], [2, 2])
})

test('a result mapper replaces even falsy values and the output policy checks the last value', async t => {
  const values = [0, false, null, '', undefined, { safe: true }, [1, 2]]
  const summaries: unknown[] = []
  const mcp = defineMcp({
    name: 'types', http, tools: {
      read: {
        input: { i: z.number() },
        middleware: [defineMiddleware({ access: ['input'], mapResult(_, ctx) { return values[Number(ctx.input.i)] } })],
        output: { maxBytes: 200, text: value => { summaries.push(value); return 'ok' } },
        execute: () => 'fixture-private'.repeat(100),
      },
    },
  })
  t.after(() => mcp.close())
  for (const [i, value] of values.entries()) {
    assert.deepEqual(await mcp.call('read', { i }), value)
    const { result } = await (await post(mcp, '', 'read', i)).json()
    assert.deepEqual(result.content, [{ type: 'text', text: 'ok' }])
    assert.deepEqual(result.structuredContent,
      Array.isArray(value) ? { items: value } : value && typeof value === 'object' ? value : undefined)
    assert.deepEqual(summaries.splice(0), [value, value])
  }
})

test('rejection, thrown handlers, failed mappers and cancellation skip outer result mapping', async t => {
  let mapped = 0
  const error = new Error('fixture-private-failure')
  const mcp = defineMcp({
    name: 'skip', http, middleware: [defineMiddleware({ mapResult() { mapped++; return 'bad' } })],
    tools: {
      reject: { middleware: [defineMiddleware({ handle() {} })], execute: () => 1 },
      fail: {
        middleware: [defineMiddleware({ access: ['result'], async handle(ctx, next) {
          try { await next() } catch { assert.equal(ctx.result, undefined) }
        } })],
        execute: () => { throw error },
      },
      after: {
        middleware: [defineMiddleware({ async handle(_, next) { await next(); throw error } })],
        execute: () => 1,
      },
      map: {
        middleware: [defineMiddleware({ async mapResult() { throw error } })],
        input: { i: z.number() }, execute: () => 1,
      },
      stop: {
        input: { i: z.number() },
        execute: () => { controller.abort(); return 42 },
      },
    },
  })
  const controller = new AbortController()
  t.after(() => mcp.close())
  await assert.rejects(mcp.call('reject'), { code: 'TOOL_REJECTED' })
  await assert.rejects(mcp.call('fail'), error)
  await assert.rejects(mcp.call('after'), error)
  await assert.rejects(mcp.call('map', { i: 0 }), error)
  for (const i of [0, 1]) {
    const reply = await (await post(mcp, '', 'map', i)).json()
    assert.equal(reply.result.isError, true)
    assert.doesNotMatch(JSON.stringify(reply), /fixture-private/)
  }
  assert.equal((await post(mcp, '', 'stop', 0, controller.signal)).status, 499)
  await setImmediate()
  assert.equal(mapped, 0)
})

test('an async result mapper holds the concurrency slot and respects the original deadline', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const gate = Promise.withResolvers<void>()
  const started = Promise.withResolvers<void>()
  let calls = 0
  let outer = 0
  const mcp = defineMcp({
    name: 'deadline',
    middleware: [defineMiddleware({ mapResult() { outer++; return 'completed' } })],
    tools: { write: {
      timeout: 30, concurrency: 1,
      middleware: [defineMiddleware({ async mapResult(value) {
        started.resolve()
        await gate.promise
        return value
      } })],
      execute: () => ++calls,
    } },
  })
  t.after(() => { gate.resolve(); return mcp.close() })
  const pending = assert.rejects(mcp.call('write'), { code: 'TOOL_TIMEOUT' })
  await started.promise
  t.mock.timers.tick(30)
  await pending
  await assert.rejects(mcp.call('write'), { code: 'TOOL_BUSY' })
  gate.resolve()
  await setImmediate()
  assert.deepEqual([calls, outer], [1, 0])
  assert.equal(await mcp.call('write'), 'completed')
})

test('validate access at registration and keep non-cloneable values private by default', async t => {
  for (const bad of [
    { mapResult: 1 }, { handle() {}, access: 'user' }, { handle() {}, access: ['unknown'] },
    { handle() {}, access: [null] }, { access: ['input'] },
  ]) {
    // @ts-expect-error invalid JavaScript definitions
    assert.throws(() => defineMcp({ name: 'bad', middleware: [bad], tools: {} }), /Middleware/)
  }
  let calls = 0
  const access: ('input' | 'user')[] = ['input']
  const check = defineMiddleware({ access, handle(ctx, next) {
    assert.ok(!('user' in ctx))
    return next()
  } })
  const fn = () => 'fixture-private'
  const input = { value: z.string().transform(() => fn) }
  const mcp = defineMcp({ name: 'copy', tools: {
    plain: { input, middleware: [trace()], execute: ({ value }) => value },
    selected: { input, middleware: [check], execute: () => ++calls },
    valid: { middleware: [check], execute: () => 42 },
    observed: {
      middleware: [defineMiddleware({ access: ['result'], handle: (_, next) => next() })],
      execute: () => fn,
    },
  } })
  access.push('user')
  t.after(() => mcp.close())
  assert.equal(await mcp.call('plain', { value: 'ok' }), fn)
  await assert.rejects(mcp.call('selected', { value: 'ok' }), /Middleware input must support structured cloning/)
  await assert.rejects(mcp.call('observed'), /Middleware result must support structured cloning/)
  assert.equal(await mcp.call('valid'), 42)
  assert.equal(calls, 0)
})
