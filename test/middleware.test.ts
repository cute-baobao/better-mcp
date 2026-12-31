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

test('each hook gets a metadata snapshot and only the caller gets the result', async t => {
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
