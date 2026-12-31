import type { BaseContext } from './index.js'
import { ToolError } from './limits.js'

type CallData = {
  /** A separate copy of the arguments after input validation and transforms. */
  readonly input: Readonly<Record<string, unknown>>
  /** A snapshot of the successful downstream value after await next(). */
  readonly result: unknown
  /** Verified identity data, available only on authenticated HTTP calls. */
  readonly user: Readonly<Record<string, unknown>> | undefined
  /** An independent HTTP header view. The transport owns the request body. */
  readonly request: Request | undefined
}

type Access = keyof CallData

/** Metadata is always available. Each layer explicitly selects any additional call data. */
export type MiddlewareContext<A extends Access = never> = {
  readonly tool: string
  readonly invocationId: string
  readonly signal: AbortSignal
  readonly authenticated: boolean
  readonly scopes: readonly string[]
  readonly locals: Readonly<Record<string, unknown>>
} & Pick<CallData, A>

export type Next = () => Promise<void>
type Hooks<A extends Access, R> = {
  extend(ctx: MiddlewareContext<Exclude<A, 'result'>>): object | Promise<object>
  handle(ctx: MiddlewareContext<A>, next: Next): void | Promise<void>
  /** Replace a successful downstream value before encoding. Undefined is an explicit replacement. */
  mapResult(value: unknown, ctx: MiddlewareContext<Exclude<A, 'result'>>): R | Promise<R>
}

/** A lists opted-in fields. R is the mapped result type. Middleware[] preserves existing tool results. */
export type Middleware<A extends Access = never, R = never> = (
  [A] extends [never] ? { readonly access?: readonly Access[] } : { readonly access: readonly A[] }
) & Partial<Hooks<A, R>> & (
  Pick<Hooks<A, R>, 'extend'> | Pick<Hooks<A, R>, 'handle'> | Pick<Hooks<A, R>, 'mapResult'>
)

export type RegisteredMiddleware = Middleware<never, unknown>

type Extension<M> = M extends { extend: (...args: never[]) => infer R }
  ? Omit<Awaited<R>, 'signal' | 'request' | 'user' | 'scopes' | '__proto__' | 'constructor' | 'prototype'>
  : {}

type Intersection<U> = (U extends unknown ? (fields: U) => void : never) extends
  (fields: infer F) => void ? F : never

export type Fields<M> = M extends readonly RegisteredMiddleware[] ? Intersection<Extension<M[number]>> : unknown

/** Infer access from this layer. NoInfer prevents an enclosing middleware array from widening it. */
export function defineMiddleware<const M extends Middleware<A, unknown>, const A extends Access = never>(
  middleware: M & { access?: readonly A[] },
): NoInfer<M> {
  return middleware
}

const keys = new Set<Access>(['input', 'result', 'request', 'user'])

export function layers(value: unknown): readonly RegisteredMiddleware[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new TypeError('Expected an array of middleware')
  return value.map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new TypeError('Expected a middleware object')
    const { extend, handle, mapResult, access = [] } = item
    if (!Array.isArray(access) || !Array.from(access).every(key => keys.has(key))) {
      throw new TypeError('Middleware access must list input, result, request or user')
    }
    const hooks = [extend, handle, mapResult].filter(fn => fn !== undefined)
    if (!hooks.length || hooks.some(fn => typeof fn !== 'function')) {
      throw new TypeError('Middleware needs an extend, handle or mapResult function')
    }
    return Object.freeze({ extend, handle, mapResult, access: Object.freeze([...new Set(access)]) })
  })
}

const reserved = new Set(['signal', 'request', 'user', 'scopes', '__proto__', 'constructor', 'prototype'])

function copy(value: unknown, key: Access) {
  try { return structuredClone(value) }
  catch { throw new TypeError('Middleware ' + key + ' must support structured cloning') }
}

export async function runMiddleware(tool: string, chain: readonly RegisteredMiddleware[], base: BaseContext,
  context: object, input: unknown, execute: (ctx: BaseContext) => unknown) {
  const { signal } = base
  const verified = 'user' in base && 'scopes' in base
  const scopes = Object.freeze(verified ? [...base.scopes as string[]] : [])
  const fields: Record<string, unknown> = Object.create(null)
  const app = { ...context }
  for (const [key, value] of Object.entries(app)) {
    if (!reserved.has(key)) fields[key] = value
  }
  const meta = { tool, signal, authenticated: verified, scopes, invocationId: crypto.randomUUID() }
  function snapshot(layer: RegisteredMiddleware, readResult?: () => unknown) {
    const ctx = { ...meta, locals: Object.freeze({ ...fields }) }
    // Opted-in data stays out of spreads, JSON logs, other layers and the executor's context.
    for (const key of layer.access ?? []) {
      if (key === 'result') {
        if (readResult) Object.defineProperty(ctx, key, { get: readResult })
        continue
      }
      let value: unknown
      if (key === 'input') value = Object.freeze(copy(input, key))
      if (key === 'user' && verified) value = Object.freeze(copy(base.user, key))
      if (key === 'request' && base.request) {
        const { url, method, headers } = base.request
        value = new Request(url, { method, headers, signal })
      }
      Object.defineProperty(ctx, key, { value })
    }
    return Object.freeze(ctx)
  }
  let result: unknown

  async function dispatch(index: number): Promise<void> {
    signal.throwIfAborted()
    const layer = chain[index]
    if (!layer) {
      const ctx = { ...app, ...fields, ...base }
      if (!base.request) delete ctx.request
      result = await execute(ctx)
      return
    }

    if (layer.extend) {
      const extra = await layer.extend(snapshot(layer))
      signal.throwIfAborted()
      if (!extra || typeof extra !== 'object' ||
        (Object.getPrototypeOf(extra) !== Object.prototype && Object.getPrototypeOf(extra) !== null)) {
        throw new TypeError('Middleware extensions must be plain objects')
      }
      for (const [key, value] of Object.entries(extra)) {
        if (reserved.has(key)) continue
        if (Object.hasOwn(fields, key)) throw new TypeError('Duplicate middleware field')
        fields[key] = value
      }
    }

    // Capture locals at entry, before inner layers add fields. Only successful calls unwind into mappers.
    const mapping = layer.mapResult && snapshot(layer)
    if (layer.handle) {
      let open = true
      let downstream: Promise<void> | undefined
      let observed: unknown
      const next = () => {
        if (!open) throw new Error('next() may only be called once during a middleware invocation')
        open = false
        downstream = dispatch(index + 1)
        if (layer.access?.includes('result')) {
          downstream = downstream.then(() => {
            signal.throwIfAborted()
            observed = copy(result, 'result')
          })
        }
        // Observe detached rejection immediately. Always wait for the real work before releasing capacity.
        void downstream.catch(() => {})
        return downstream
      }
      try {
        await layer.handle(snapshot(layer, () => observed), next)
      } finally {
        open = false
        if (downstream) await downstream
      }
      if (!downstream) throw new ToolError('TOOL_REJECTED')
    } else {
      await dispatch(index + 1)
    }
    if (layer.mapResult && mapping) {
      signal.throwIfAborted()
      result = await layer.mapResult(result, mapping)
      signal.throwIfAborted()
    }
  }

  await dispatch(0)
  return result
}
