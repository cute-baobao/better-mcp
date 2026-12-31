import type { BaseContext } from './index.js'

export type ToolErrorCode = 'TOOL_TIMEOUT' | 'TOOL_BUSY' | 'RESULT_TOO_LARGE' | 'TOOL_REJECTED'

/** A stable public code, independent of the transport or the underlying exception. */
export class ToolError extends Error {
  readonly code: ToolErrorCode

  constructor(code: ToolErrorCode) {
    super(code)
    this.name = 'ToolError'
    this.code = code
  }
}

export function failureMessage(name: string, error: unknown) {
  if (error instanceof ToolError) {
    const code = error.code
    if (code === 'TOOL_TIMEOUT' || code === 'TOOL_BUSY' || code === 'RESULT_TOO_LARGE' || code === 'TOOL_REJECTED') return code
  }
  return `Tool "${name}" failed`
}

export type ToolOutput = {
  /** UTF-8 size of the complete tool result, excluding transport metadata. */
  maxBytes: number
  /** Optional replacement for the text content, keeping structured data intact. */
  text?: string | ((value: unknown) => string)
}

function positive(key: string, value: unknown, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > max) {
    throw new TypeError(`Invalid ${key}: expected a positive integer up to ${max}`)
  }
  return value
}

export function outputOptions(value: unknown): ToolOutput | undefined {
  if (value === undefined) return
  if (!value || typeof value !== 'object' || Array.isArray(value) || !('maxBytes' in value)) {
    throw new TypeError('Expected output.maxBytes')
  }
  const maxBytes = positive('output.maxBytes', value.maxBytes)
  const text = 'text' in value ? value.text : undefined
  if (text === undefined) return { maxBytes }
  if (typeof text !== 'string' && typeof text !== 'function') throw new TypeError('Invalid output.text')
  return { maxBytes, text: text as string | ((value: unknown) => string) }
}

type Run = (parsed: unknown, base: BaseContext) => Promise<unknown>

export function withLimits(spec: Record<string, unknown>, run: Run): Run {
  if (spec.concurrency === undefined && spec.timeout === undefined) return run
  const capacity = spec.concurrency === undefined ? Infinity : positive('concurrency', spec.concurrency)
  const timeout = spec.timeout === undefined ? undefined : positive('timeout', spec.timeout, 2_147_483_647)
  let active = 0
  return async (parsed, base) => {
    base.signal.throwIfAborted()
    if (active >= capacity) throw new ToolError('TOOL_BUSY')
    active++
    if (timeout === undefined) {
      try { return await run(parsed, base) }
      finally { active-- }
    }

    const controller = new AbortController()
    const stop = Promise.withResolvers<never>()
    const cancel = (reason: unknown) => {
      stop.reject(reason)
      controller.abort(reason)
    }
    const onAbort = () => cancel(base.signal.reason)
    base.signal.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => cancel(new ToolError('TOOL_TIMEOUT')), timeout)
    // Keep the slot until the actual work stops, even when the caller has left.
    const work = run(parsed, { ...base, signal: controller.signal }).finally(() => { active-- })
    try { return await Promise.race([work, stop.promise]) }
    finally {
      clearTimeout(timer)
      base.signal.removeEventListener('abort', onAbort)
    }
  }
}
