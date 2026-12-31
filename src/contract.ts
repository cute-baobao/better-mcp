import type { $ZodObject, $ZodShape, $strip, input, output } from 'zod/v4/core'
import type { ToolOutput } from './limits.js'
import type { Fields, RegisteredMiddleware } from './middleware.js'

export { defineMiddleware, type Middleware, type MiddlewareContext, type Next } from './middleware.js'

export { ToolError, type ToolErrorCode, type ToolOutput } from './limits.js'

/** A fresh context for each tool invocation. Only HTTP calls have a request. */
export type BaseContext = {
  readonly signal: AbortSignal
  readonly request?: Request
}

/** Returned by an application after verifying its credential. */
export type AuthIdentity<User extends object> = {
  readonly user: User
  readonly scopes?: readonly string[]
  readonly expiresAt?: Date
  readonly clientId?: string
}

/** An HTTP gate. Only a verified identity may enter the MCP dispatcher. */
export type AuthPlugin<User extends object> = {
  readonly requiredScopes?: readonly string[]
  readonly resourceMetadataUrl?: string
  authorize(request: Request, allow: (identity: AuthIdentity<User>) => Promise<Response>): Promise<Response>
}

export type AuthenticatedContext<User extends object> = BaseContext & {
  readonly request: Request
  readonly user: User
  readonly scopes: readonly string[]
}

type CallContext<User extends object> =
  [User] extends [never] ? BaseContext : AuthenticatedContext<User>

type Schema = $ZodShape | $ZodObject
type ObjectSchema<S> =
  S extends $ZodObject ? S :
  S extends $ZodShape ? $ZodObject<S, $strip> : never

type Parsed<S> = S extends Schema ? output<ObjectSchema<S>> : Record<string, never>

/** Discovery hints. Kept structural so consumers do not need Node's global types. */
export type ToolAnnotations = {
  title?: string
  readOnlyHint?: boolean
  destructiveHint?: boolean
  idempotentHint?: boolean
  openWorldHint?: boolean
}

type ToolSpec<S, C, Scopes = readonly string[], M = readonly RegisteredMiddleware[]> = {
  name?: never
  description?: string
  /** Client-facing hints only. Access control is enforced separately by scopes. */
  annotations?: ToolAnnotations
  /** All declared scopes must be granted for discovery and execution. */
  scopes?: Scopes
  /** Milliseconds from admission, including context setup. */
  timeout?: number
  /** Maximum running invocations of this tool on this server instance. */
  concurrency?: number
  middleware?: M & readonly RegisteredMiddleware[]
  output?: ToolOutput
  input?: S & Schema
  execute: (input: Parsed<S>, ctx: C) => unknown
}

type Layers<L> = {
  [K in keyof L]: (() => unknown) | { middleware?: L[K] }
}
type Tools<S, C, User, L> = {
  [K in keyof S]: (() => unknown) | ToolSpec<S[K], C & Fields<K extends keyof L ? L[K] : []>,
    [User] extends [never] ? never : readonly string[]>
}

type CallArgs<T> = T extends { input: infer S }
  ? {} extends input<ObjectSchema<S>>
    ? [input?: input<ObjectSchema<S>>]
    : [input: input<ObjectSchema<S>>]
  : []

// Global layers surround tool layers. The first mapper in registration order runs last.
type MapValue<Layer, Fallback> = Layer extends { mapResult: (...args: never[]) => infer R }
  ? Awaited<R> : Fallback

type Mapped<Chain, Value> =
  Chain extends readonly [] ? Value :
  Chain extends readonly [infer Outer, ...infer Inner] ? MapValue<Outer, Mapped<Inner, Value>> :
  Chain extends readonly (infer Layer)[] ? Value | MapValue<Layer, never> : Value

type RawResult<T> =
  T extends (...args: never[]) => infer R ? Awaited<R> :
  T extends { execute: (...args: never[]) => infer R } ? Awaited<R> : never

type Result<T> = T extends { middleware: infer Chain } ? Mapped<Chain, RawResult<T>> : RawResult<T>

/** The only interface a framework adapter needs. */
export type McpHttpHandler = {
  /** A detached Fetch API handler. Mount it on your own MCP route. */
  fetch(request: Request): Promise<Response>
  /** For middleware that already read this request's JSON body. */
  fetchParsed?(request: Request, parsedBody: unknown): Promise<Response>
}

export type HttpOptions = {
  /** Use JSON for single results and accept simple JSON clients on the legacy path. */
  responseMode?: 'auto' | 'json'
}

export type HttpServer = McpHttpHandler & {
  /** Reuse the request's headers and signal with JSON already read by middleware. */
  fetchParsed(request: Request, parsedBody: unknown): Promise<Response>
  /** Serve /mcp on 127.0.0.1. Use port 0 to request a free port. */
  listen(port: number): Promise<void>
  /** The local endpoint after listen() resolves. */
  readonly url: string | undefined
  /** Shut down this instance and cancel outstanding work. Safe to repeat. */
  close(): Promise<void>
}

export type Server<T, Global extends readonly RegisteredMiddleware[] = []> = HttpServer & {
  /** Validate a local call and return its final JavaScript value after result mapping. */
  call<K extends keyof T & string>(
    name: K, ...args: CallArgs<T[NoInfer<K>]>
  ): Promise<Mapped<Global, Result<T[K]>>>
  /** Serve MCP on stdin and stdout. Send application logs to stderr. */
  stdio(): Promise<void>
}

/** Define a reusable tool. Its key in tools determines its public name. */
export function defineTool<const S, const T, C extends BaseContext = BaseContext,
  const M extends readonly RegisteredMiddleware[] = []>(tool: ToolSpec<S, C & Fields<M>, readonly string[], M> & T): T {
  return tool
}

/** Declare a set of typed tools once for local calls, HTTP and stdio. */
export type DefineMcp<FetchOnly extends boolean> = <
  const S,
  const T extends Record<string, unknown>,
  C extends object = {},
  User extends object = never,
  const M extends readonly RegisteredMiddleware[] = [],
  const L = {},
>(config: {
  name: string
  version?: string
  http?: HttpOptions
  /** HTTP authentication runs before protocol negotiation, discovery and calls. */
  auth?: AuthPlugin<User>
  /** Put context before tools so TypeScript can infer its return fields in execute. */
  context?: (ctx: CallContext<User>) => C | Promise<C>
  middleware?: M
  tools: Tools<S, CallContext<User> & Omit<C, keyof CallContext<User>> & Fields<M>, User, L> & Layers<L> & T
}) => FetchOnly extends true ? EdgeServer : [User] extends [never] ? Server<T, M> : HttpServer

export type EdgeServer = Pick<HttpServer, 'fetch' | 'fetchParsed' | 'close'>
