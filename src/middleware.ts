import type { BaseContext } from './index.js'
import { ToolError } from './limits.js'

/** An allowlist of call metadata. Application fields must be deliberately provided by context. */
export type MiddlewareContext = {
  readonly tool: string
  readonly invocationId: string
  readonly signal: AbortSignal
  readonly authenticated: boolean
  readonly scopes: readonly string[]
  readonly locals: Readonly<Record<string, unknown>>
}

export type Next = () => Promise<void>
type Extend = (ctx: MiddlewareContext) => object | Promise<object>
type Handle = (ctx: MiddlewareContext, next: Next) => void | Promise<void>
export type Middleware = { extend: Extend; handle?: Handle } | { extend?: Extend; handle: Handle }

type Extension<M> = M extends { extend: (...args: never[]) => infer R }
  ? Omit<Awaited<R>, 'signal' | 'request' | 'user' | 'scopes' | '__proto__' | 'constructor' | 'prototype'>
  : {}

type Intersection<U> = (U extends unknown ? (fields: U) => void : never) extends
  (fields: infer F) => void ? F : never

export type Fields<M> = M extends readonly Middleware[] ? Intersection<Extension<M[number]>> : unknown

export function defineMiddleware<const M extends Middleware>(middleware: M): M {
  return middleware
}

export function layers(value: unknown): readonly Middleware[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new TypeError('Expected an array of middleware')
  return value.map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item) ||
      (item.extend === undefined && item.handle === undefined) ||
      (item.extend !== undefined && typeof item.extend !== 'function') ||
      (item.handle !== undefined && typeof item.handle !== 'function')) {
      throw new TypeError('Middleware needs an extend or handle function')
    }
    return { extend: item.extend, handle: item.handle }
  })
}

const reserved = new Set(['signal', 'request', 'user', 'scopes', '__proto__', 'constructor', 'prototype'])

export async function runMiddleware(tool: string, chain: readonly Middleware[], base: BaseContext,
  context: object, execute: (ctx: BaseContext) => unknown) {
  const { signal } = base
  const verified = 'user' in base && 'scopes' in base
  const scopes = Object.freeze(verified ? [...base.scopes as string[]] : [])
  const fields: Record<string, unknown> = Object.create(null)
  const app = { ...context }
  for (const [key, value] of Object.entries(app)) {
    if (!reserved.has(key)) fields[key] = value
  }
  const meta = { tool, signal, authenticated: verified, scopes, invocationId: crypto.randomUUID() }
  const snapshot = () => Object.freeze({ ...meta, locals: Object.freeze({ ...fields }) })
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
      const extra = await layer.extend(snapshot())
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

    if (!layer.handle) return dispatch(index + 1)
    let open = true
    let downstream: Promise<void> | undefined
    const next = () => {
      if (!open) throw new Error('next() may only be called once during a middleware invocation')
      open = false
      downstream = dispatch(index + 1)
      // A handler may forget to await next(). Observe rejection immediately and
      // keep execution capacity until the downstream work actually settles.
      void downstream.catch(() => {})
      return downstream
    }
    try {
      await layer.handle(snapshot(), next)
    } finally {
      open = false
      if (downstream) await downstream
    }
    if (!downstream) throw new ToolError('TOOL_REJECTED')
  }

  await dispatch(0)
  return result
}
