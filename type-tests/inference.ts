import { defineMcp, defineTool, type BaseContext } from '@redbao/better-mcp'
import { z } from 'zod'

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2)
    ? true : false
type Check<T extends true> = T

const lookup = defineTool({
  input: z.object({ id: z.string().transform(s => s.length) }),
  execute: async ({ id }, ctx) => {
    type Parsed = [Check<Equal<typeof id, number>>, Check<Equal<typeof ctx, BaseContext>>]
    return { size: id }
  },
})

async function getApiLatency({ percentile }: { percentile: number }) {
  return percentile.toFixed(1)
}

const mcp = defineMcp({
  name: 'inference',
  context: async ({ request, signal }) => ({
    userId: request?.headers.get('x-id') ?? 'guest',
    cancelled: signal.aborted,
  }),
  tools: {
    find: lookup,
    latency: {
      input: { percentile: z.number().default(70) },
      execute: getApiLatency,
    },
    whoami: {
      description: 'Current user',
      execute: (_, ctx) => {
        type Context = [
          Check<Equal<typeof ctx.userId, string>>,
          Check<Equal<typeof ctx.signal, AbortSignal>>,
          Check<Equal<typeof ctx.request, Request | undefined>>,
          Check<Equal<typeof ctx.cancelled, boolean>>,
        ]
        return ctx.userId
      },
    },
    maybe: {
      input: z.object({ query: z.string().optional() }),
      execute: ({ query }) => query,
    },
    done: () => {},
  },
})

const size = mcp.call('find', { id: 'abc' })
const latency = mcp.call('latency')
const user = mcp.call('whoami')
const optional = mcp.call('maybe')
const none = mcp.call('done')
type Calls = [
  Check<Equal<typeof size, Promise<{ size: number }>>>,
  Check<Equal<typeof latency, Promise<string>>>,
  Check<Equal<typeof user, Promise<string>>>,
  Check<Equal<typeof optional, Promise<string | undefined>>>,
  Check<Equal<typeof none, Promise<void>>>,
]

// @ts-expect-error External keys are the only registered names
mcp.call('lookup', { id: 'abc' })
// @ts-expect-error A default makes the input optional, not untyped
mcp.call('latency', { percentile: false })
// @ts-expect-error A required argument cannot be omitted
mcp.call('find')
// @ts-expect-error Transform results only enter the executor
mcp.call('find', { id: 3 })
// @ts-expect-error Argument-less objects receive context through execute
mcp.call('whoami', {})
// @ts-expect-error A single configuration object is required
defineMcp('x', { ping: () => 'pong' })
// @ts-expect-error Tools cannot declare another name
defineTool({ name: 'inner', execute: () => 'pong' })
// @ts-expect-error The schema must describe an object
defineTool({ input: z.string(), execute: () => 'pong' })
// @ts-expect-error A standalone tool only sees the base context
defineTool({ execute: (_, ctx) => ctx.userId })
// @ts-expect-error The executor must accept the parsed input
defineMcp({ name: 'x', tools: { x: { input: { percentile: z.string() }, execute: getApiLatency } } })
// @ts-expect-error Only object maps can register tools
defineMcp({ name: 'x', tools: [() => 'pong'] })
// @ts-expect-error Inline tools cannot override their public key either
defineMcp({ name: 'x', tools: { bad: { name: 'inner', execute: () => 1 } } })
// @ts-expect-error An object needs an executor
defineMcp({ name: 'x', tools: { bad: { description: 'missing executor' } } })
// @ts-expect-error Argument types need an input schema
defineMcp({ name: 'x', tools: { bad: { execute: (input: { id: string }) => input.id } } })

const contextLast = defineMcp({
  name: 'existing',
  tools: { current: { execute: (_, ctx) => ctx.userId } },
  context: ({ request }: BaseContext) => ({ userId: request?.headers.get('x-id') ?? 'guest' }),
})
const current = contextLast.call('current')
type ContextLast = Check<Equal<typeof current, Promise<string>>>
