import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { defineMcp, defineTool } from '@redbao/better-mcp'
import { mcp } from '../examples/mcp.ts'

test('the tabletop example supports inference-friendly raw business results', async () => {
  assert.equal(await mcp.call('ping'), 'pong')
  assert.equal(await mcp.call('add', { a: 2, b: 3 }), 5)
  assert.deepEqual(await mcp.call('score', { player: 'Ada' }), {
    player: 'Ada', points: 0, round: 3,
  })
  const roll = await mcp.call('roll')
  assert.ok(Number.isInteger(roll) && roll >= 1 && roll <= 6)
  // @ts-expect-error The public key is roll.
  await assert.rejects(mcp.call('rollDice'), /Unknown MCP tool/)
  // @ts-expect-error Prototype members are not tools.
  await assert.rejects(mcp.call('constructor'), /Unknown MCP tool/)
  // @ts-expect-error Both arguments are required.
  await assert.rejects(mcp.call('add', { a: 2 }), z.ZodError)
  await assert.rejects(mcp.call('roll', { sides: 101 }), z.ZodError)
})

test('short functions receive zero arguments and existing functions accept parsed objects', async () => {
  const calls: number[] = []
  function getLatency({ percentile }: { percentile: number }) {
    calls.push(percentile)
    return { percentile }
  }
  const tool = defineTool({ input: { percentile: z.number().default(70) }, execute: getLatency })
  const server = defineMcp({
    name: 'service',
    tools: { count: (...args) => args.length, latency: tool, second: tool },
  })
  assert.equal(await server.call('count'), 0)
  assert.deepEqual(await server.call('latency'), { percentile: 70 })
  assert.deepEqual(await server.call('second', { percentile: 90 }), { percentile: 90 })
  assert.deepEqual(calls, [70, 90])
  // @ts-expect-error No arguments allowed.
  await assert.rejects(server.call('count', { extra: true }), z.ZodError)
  // @ts-expect-error Unknown field.
  await assert.rejects(server.call('latency', { typo: 50 }), z.ZodError)
  // @ts-expect-error Null is not an input object.
  await assert.rejects(server.call('latency', null), z.ZodError)
})

test('async refinements and transforms run before context and execution, exactly once', async () => {
  const trace: string[] = []
  const input = z.object({
    word: z.string().transform(async word => {
      trace.push('transform')
      return word.toUpperCase()
    }),
  }).refine(async ({ word }) => {
    trace.push('refine')
    return word !== 'INVALID'
  })
  const server = defineMcp({
    name: 'parse',
    context: async ({ signal, request }) => {
      trace.push('context')
      assert.equal(request, undefined)
      assert.ok(signal instanceof AbortSignal)
      return { user: 'local' }
    },
    tools: {
      echo: {
        input,
        execute: async (args, ctx) => {
          trace.push('execute')
          return [args, ctx.user]
        },
      },
    },
  })
  const extra = { word: 'hi', other: 123 }
  assert.deepEqual(await server.call('echo', extra), [{ word: 'HI' }, 'local'])
  assert.deepEqual(trace, ['transform', 'refine', 'context', 'execute'])
  trace.length = 0
  await assert.rejects(server.call('echo', { word: 'invalid' }), z.ZodError)
  assert.deepEqual(trace, ['transform', 'refine'])
})

test('local calls preserve return objects and exception identity', async () => {
  const result = { balance: 10n }
  const error = new Error('internal information')
  const server = defineMcp({
    name: 'native',
    tools: {
      read: () => result,
      fail: () => { throw error },
      nothing: () => {},
    },
  })
  assert.equal(await server.call('read'), result)
  await assert.rejects(server.call('fail'), e => e === error)
  assert.equal(await server.call('nothing'), undefined)
})

test('concurrent calls get independent context and a fresh signal', async () => {
  let id = 0
  const server = defineMcp({
    name: 'context',
    context: () => ({ id: ++id }),
    tools: { info: { execute: (input, ctx) => ({ input, ...ctx }) } },
  })
  const [a, b] = await Promise.all([server.call('info'), server.call('info')])
  assert.deepEqual(a.input, {})
  assert.notEqual(a.id, b.id)
  assert.notEqual(a.signal, b.signal)
  assert.equal(a.request, undefined)
})

test('invalid JS definitions fail on registration with the offending tool name', () => {
  for (const tool of [
    3, null, {}, { execute: true }, { name: 'other', execute() {} },
    { description: 123, execute() {} },
    { input: { q: 'text' }, execute() {} },
    { input: z.string(), execute() {} },
    { input: { date: z.date() }, execute() {} },
  ]) {
    // @ts-expect-error Deliberately malformed JS tool definitions.
    assert.throws(() => defineMcp({ name: 'oops', tools: { broken: tool } }), /broken/)
  }
  for (const name of ['', 'two words', 'x'.repeat(129), 'constructor', '__proto__']) {
    assert.throws(() => defineMcp({ name: 'oops', tools: { [name]: (): number => 1 } }), /tool name/)
  }
  // @ts-expect-error Tools must be keyed by name.
  assert.throws(() => defineMcp({ name: 'oops', tools: [] }), /tools/)
  assert.throws(() => defineMcp({ name: ' ', tools: {} }), /name/)
  // @ts-expect-error Context must be a function.
  assert.throws(() => defineMcp({ name: 'oops', tools: {}, context: false }), /context/)
})

test('closing cancels work, releases entry points and is idempotent', async () => {
  const started = Promise.withResolvers<void>()
  const server = defineMcp({
    name: 'wait',
    tools: {
      untilClosed: {
        execute: (_, { signal }) => {
          started.resolve()
          return new Promise(resolve => signal.addEventListener('abort', () => resolve('stopped')))
        },
      },
    },
  })
  const running = server.call('untilClosed')
  await started.promise
  await Promise.all([server.close(), server.close()])
  assert.equal(await running, 'stopped')
  await assert.rejects(server.call('untilClosed'), { name: 'AbortError' })
  await assert.rejects(server.listen(0), { name: 'AbortError' })
  await assert.rejects(server.stdio(), { name: 'AbortError' })
  assert.equal((await server.fetch(new Request('http://localhost/mcp'))).status, 503)
})

test('custom context cannot supply transport-owned fields', async () => {
  const server = defineMcp({
    name: 'reserved',
    context: () => ({ signal: 'overridden', request: 'untrusted', id: 42 }),
    tools: { who: { execute: (_, ctx) => ctx } },
  })
  const ctx = await server.call('who')
  assert.ok(ctx.signal instanceof AbortSignal)
  assert.equal('request' in ctx, false)
  assert.equal(ctx.id, 42)
})
