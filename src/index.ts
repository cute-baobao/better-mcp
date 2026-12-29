import type { z } from 'zod'
import { createServer } from './server.js'

/** A fresh context for each tool invocation. Only HTTP calls have a request. */
export type BaseContext = {
  readonly signal: AbortSignal
  readonly request?: Request
}

type Schema = z.ZodRawShape | z.ZodObject
type ObjectSchema<S> =
  S extends z.ZodObject ? S :
  S extends z.ZodRawShape ? z.ZodObject<S> : never

type Parsed<S> = S extends Schema ? z.output<ObjectSchema<S>> : Record<string, never>

type ToolSpec<S, C> = {
  name?: never
  description?: string
  input?: S & Schema
  execute: (input: Parsed<S>, ctx: C) => unknown
}

type Tools<S, C> = {
  [K in keyof S]: (() => unknown) | ToolSpec<S[K], C>
}

type CallArgs<T> = T extends { input: infer S }
  ? {} extends z.input<ObjectSchema<S>>
    ? [input?: z.input<ObjectSchema<S>>]
    : [input: z.input<ObjectSchema<S>>]
  : []

type Result<T> =
  T extends (...args: never[]) => infer R ? Awaited<R> :
  T extends { execute: (...args: never[]) => infer R } ? Awaited<R> : never

export type Server<T> = {
  /** Validate a local call and return the original JavaScript result. */
  call<K extends keyof T & string>(
    name: K, ...args: CallArgs<T[NoInfer<K>]>
  ): Promise<Result<T[K]>>
  /** A detached Fetch API handler. Mount it on your own MCP route. */
  fetch(request: Request): Promise<Response>
  /** Serve /mcp on 127.0.0.1. Use port 0 to request a free port. */
  listen(port: number): Promise<void>
  /** The local endpoint after listen() resolves. */
  readonly url: string | undefined
  /** Serve MCP on stdin and stdout. Send application logs to stderr. */
  stdio(): Promise<void>
  /** Shut down this instance and cancel outstanding work. Safe to repeat. */
  close(): Promise<void>
}

/** Define a reusable tool. Its key in tools determines its public name. */
export function defineTool<const S, const T>(tool: ToolSpec<S, BaseContext> & T): T {
  return tool
}

/** Declare a set of typed tools once for local calls, HTTP and stdio. */
export function defineMcp<
  const S,
  const T extends Record<string, unknown>,
  C extends object = {},
>(config: {
  name: string
  version?: string
  /** Put context before tools so TypeScript can infer its return fields in execute. */
  context?: (ctx: BaseContext) => C | Promise<C>
  tools: Tools<S, BaseContext & Omit<C, keyof BaseContext>> & T
}): Server<T> {
  return createServer(config) as Server<T>
}
