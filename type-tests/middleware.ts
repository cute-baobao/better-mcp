import { defineMcp, defineMiddleware, defineTool, type Middleware } from '@redbao/better-mcp'
import { bearer } from '@redbao/better-mcp/auth'
import { z } from 'zod'

const request = defineMiddleware({
  extend: ctx => ({ trace: ctx.invocationId }),
  handle: async (ctx, next) => {
    const name: string = ctx.tool
    const id: string = ctx.invocationId
    // @ts-expect-error this layer did not request HTTP metadata
    ctx.request
    // @ts-expect-error this layer did not request the verified user
    ctx.user
    // @ts-expect-error this layer did not request parsed arguments
    ctx.input
    // @ts-expect-error the tool result is not middleware metadata
    ctx.result
    // @ts-expect-error locals must be narrowed before use
    const trace: string = ctx.locals.trace
    const proceed: () => Promise<void> = next
    // @ts-expect-error middleware cannot grant additional permissions
    ctx.scopes.push('admin')
    // @ts-expect-error the next link accepts no context overrides
    await next({ user: { id: 'admin' } })
  },
})
const audit = defineMiddleware({ extend: async () => ({ before: Date.now() }) })
const also = defineMiddleware({ extend: () => ({ id: 1 as const }) })
const standalone = defineTool({
  middleware: [request, also],
  input: { id: z.number() },
  execute: ({ id }, ctx) => {
    const trace: string = ctx.trace
    const one: 1 = ctx.id
    // @ts-expect-error no audit layer
    ctx.before
    return id + one
  },
})
const server = defineMcp({
  name: 'app',
  middleware: [request],
  context: () => ({ greeting: 'hi' }),
  tools: {
    example: {
      middleware: [audit, also],
      input: { word: z.string().transform(text => text.length) },
      execute: ({ word }, ctx) => {
        const counter: number = word
        const before: number = ctx.before
        const trace: string = ctx.trace
        const id: 1 = ctx.id
        const greeting: string = ctx.greeting
        // @ts-expect-error no auth plugin
        ctx.user
        // @ts-expect-error middleware fields keep their inferred type
        ctx.trace.toFixed()
        return { before, trace, counter, greeting, id }
      },
    },
    other: { execute: (_, ctx) => {
      // @ts-expect-error per-tool injection is isolated
      ctx.before
      return ctx.trace
    } },
  },
})
const result: Promise<{ before: number; trace: string; counter: number; greeting: string; id: 1 }> =
  server.call('example', { word: 'hello' })
const other: Promise<string> = server.call('other')
// @ts-expect-error callers still provide raw inputs
server.call('example', { word: 42 })
defineMcp({ name: 'standalone', tools: { standalone } })
defineMcp({
  name: 'auth', auth: bearer(() => ({ user: { id: 1 } })),
  middleware: [defineMiddleware({ extend: () => ({ user: false, signal: 'no', scopes: ['more'] }) })],
  tools: { write: { scopes: ['edit'], execute: (_, ctx) => {
    const id: number = ctx.user.id
    const signal: AbortSignal = ctx.signal
    return id
  } } },
})
// @ts-expect-error middleware is a list
defineMcp({ name: 'bad', middleware: request, tools: {} })
// @ts-expect-error handle cannot replace a result, use mapResult instead
defineMiddleware({ handle: async () => ({ something: 123 }) })

const calculate = defineMiddleware({
  access: ['input', 'result'],
  extend(ctx) {
    const unit: unknown = ctx.input.unit
    // @ts-expect-error no result before the handler
    ctx.result
    return { label: 'total' }
  },
  async handle(ctx, next) {
    // @ts-expect-error opt in to request independently
    ctx.request
    // @ts-expect-error opt in to user independently
    ctx.user
    // @ts-expect-error the validated arguments are read-only
    ctx.input.unit = 'admin'
    const done: void = await next()
    const observed: unknown = ctx.result
    // @ts-expect-error use mapResult to change a successful value
    ctx.result = 10
  },
  async mapResult(value, ctx) {
    // @ts-expect-error a reusable mapper must narrow its value
    value.toFixed()
    // @ts-expect-error read the value from the first parameter
    ctx.result
    return { total: Number(value), unit: String(ctx.input.unit) }
  },
})
const decorated = defineTool({
  middleware: [calculate],
  input: { unit: z.string() },
  execute: ({ unit }, ctx) => unit.length + ctx.label.length,
})
const mapped = defineMcp({
  name: 'mapped',
  middleware: [defineMiddleware({ handle: (_, next) => next() })],
  tools: {
    decorated,
    single: { middleware: [calculate], execute: () => 1 },
    plain: () => 'hello',
  },
})
const standaloneValue: Promise<{ total: number; unit: string }> = mapped.call('decorated', { unit: 'kg' })
const mappedValue: Promise<{ total: number; unit: string }> = mapped.call('single')
const unmapped: Promise<string> = mapped.call('plain')
// @ts-expect-error a mapped tool no longer returns its original number
const rawValue: Promise<number> = mapped.call('single')
// @ts-expect-error mapping preserves required raw tool arguments
mapped.call('decorated')
const wrapped = defineMcp({
  name: 'wrapped',
  middleware: [
    defineMiddleware({ mapResult: value => String(value) }),
    defineMiddleware({ mapResult: () => true }),
  ],
  tools: { decorated, plain: () => 1 },
})
const latest: Promise<string> = wrapped.call('decorated', { unit: 'kg' })
const latestPlain: Promise<string> = wrapped.call('plain')
defineMiddleware({
  access: ['user', 'request'],
  handle(ctx, next) {
    const team: unknown = ctx.user?.team
    const url: string | undefined = ctx.request?.url
    // @ts-expect-error requesting HTTP metadata does not request arguments
    ctx.input
    return next()
  },
})
// @ts-expect-error access must be an array of known fields
defineMiddleware({ access: ['headers'], handle() {} })
// @ts-expect-error access without a hook is not a middleware
defineMiddleware({ access: ['input'] })

const legacy: Middleware[] = [
  defineMiddleware({ handle: (_, next) => next() }),
]
const legacyCall: Promise<number> = defineMcp({
  name: 'legacy', middleware: legacy, tools: { ping: () => 1 },
}).call('ping')
