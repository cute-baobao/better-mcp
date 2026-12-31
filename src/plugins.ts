import { ToolError } from './limits.js'
import { defineMiddleware, type Middleware } from './middleware.js'

export type AuditEvent = {
  readonly invocationId: string
  readonly tool: string
  readonly authenticated: boolean
  readonly outcome: 'completed' | 'failed' | 'rejected' | 'cancelled' | 'timeout'
  readonly elapsedMs: number
}

/** Give the executor a fresh correlation ID without trusting incoming headers. */
export function trace() {
  return defineMiddleware({ extend: ({ invocationId }) => ({ traceId: invocationId }) })
}

/** Best-effort, completion-only telemetry. A failed sink cannot turn a successful write into a retry. */
export function audit(write: (event: AuditEvent) => void | Promise<void>): Middleware {
  if (typeof write !== 'function') throw new TypeError('An audit sink is required')
  return defineMiddleware({
    async handle({ tool, invocationId, authenticated, signal }, next) {
      const start = performance.now()
      let outcome: AuditEvent['outcome'] = 'completed'
      try { await next() }
      catch (error) {
        outcome = error instanceof ToolError && error.code === 'TOOL_REJECTED' ? 'rejected' : 'failed'
        throw error
      } finally {
        if (signal.aborted) outcome = signal.reason instanceof ToolError && signal.reason.code === 'TOOL_TIMEOUT'
          ? 'timeout' : 'cancelled'
        const elapsedMs = performance.now() - start
        try { await write(Object.freeze({ tool, invocationId, authenticated, outcome, elapsedMs })) }
        catch { /* Best-effort telemetry. */ }
      }
    },
  })
}

/** A single fixed window shared by all uses of this plugin instance. */
export function rateLimit({ limit, windowMs }: { limit: number; windowMs: number }): Middleware {
  if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(windowMs) || windowMs < 1) {
    throw new TypeError('limit and windowMs must be positive integers')
  }
  let end = 0
  let count = 0
  return defineMiddleware({
    handle(_, next) {
      const now = performance.now()
      if (now >= end) {
        end = now + windowMs
        count = 0
      }
      if (count >= limit) throw new ToolError('TOOL_REJECTED')
      count++
      return next()
    },
  })
}
