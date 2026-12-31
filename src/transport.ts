import type { McpHandlerRequestOptions, McpHttpHandler } from '@modelcontextprotocol/server'
import type { HttpOptions } from './index.js'
import { legacyVersions, plainCall } from './json.js'
import type { Lifetime } from './lifetime.js'
import { commonJson } from './media.js'
import type { CompiledTool } from './tools.js'

let modulePromise: Promise<typeof import('./sdk.js')> | undefined
const loadSdk = () => modulePromise ??= import('./sdk.js')

export type Service = {
  name: string
  version: string
  registry: ReadonlyMap<string, CompiledTool>
  lifetime: Lifetime
  requiredScopes: string[] | undefined
}

function error(status: number, code: number, message: string) {
  return Response.json({ jsonrpc: '2.0', id: null, error: { code, message } }, { status })
}

// Match the SDK's byte limit, including chunked uploads without Content-Length.
// Reading the stream once lets any fallback reuse the same parsed body.
const maxBytes = 4 * 1024 * 1024
const decoder = new TextDecoder()
async function readJson(request: Request, options?: McpHandlerRequestOptions) {
  if (Number(request.headers.get('content-length')) > maxBytes) {
    // Cancellation can be asynchronous (even stalled). Do not delay the 413.
    void request.body?.cancel().catch(() => {})
    return undefined
  }
  if (options && Object.hasOwn(options, 'parsedBody')) {
    // Snapshot middleware data with wire semantics. This keeps implicit values,
    // getters and later mutations out of dispatch without a second Request.
    const text = JSON.stringify(options.parsedBody)
    if (text === undefined) throw new TypeError('Missing JSON value')
    // UTF-8 uses at most three bytes per UTF-16 code unit.
    if (text.length > maxBytes) return undefined
    if (text.length * 3 > maxBytes) {
      const bytes = typeof Buffer === 'undefined' ? new TextEncoder().encode(text).length : Buffer.byteLength(text)
      if (bytes > maxBytes) return undefined
    }
    return JSON.parse(text) as unknown
  }
  const reader = request.body?.getReader()
  if (!reader) throw new Error('Missing request body')
  // Bound memory by payload bytes even if the peer sends one byte per chunk.
  // Grow only on demand and decode the complete UTF-8 sequence just once.
  let data: Uint8Array | undefined
  let length = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      const next = length + value.byteLength
      if (next > maxBytes) {
        void reader.cancel().catch(() => {})
        return undefined
      }
      if (!data || next > data.byteLength) {
        const capacity = data ? Math.min(maxBytes, Math.max(next, data.byteLength * 2)) : next
        const larger = new Uint8Array(capacity)
        if (data) larger.set(data)
        data = larger
      }
      data.set(value, length)
      length = next
    }
  } finally {
    reader.releaseLock()
  }
  if (data && data.byteLength !== length) data = data.subarray(0, length)
  return JSON.parse(decoder.decode(data)) as unknown
}

export function createHttpHandler(service: Service, { responseMode = 'auto' }: HttpOptions = {}) {
  if (responseMode !== 'json' && responseMode !== 'auto') throw new TypeError('Invalid HTTP responseMode')
  type Handler = Pick<McpHttpHandler, 'fetch' | 'close'>
  let sdk: Promise<Handler> | undefined
  const load = () => sdk ??= loadSdk().then(module => module.createSdkHandler(service, responseMode))

  return {
    async fetch(request: Request, options?: McpHandlerRequestOptions) {
      const stream = responseMode === 'auto'
      const accept = request.headers.get('accept')
      const both = accept?.includes('application/json') && accept.includes('text/event-stream')
      if (stream && !both && !(options && Object.hasOwn(options, 'parsedBody'))) {
        return (await load()).fetch(request, options)
      }
      const type = request.headers.get('content-type')
      if (!commonJson(type) && !(await loadSdk()).isJsonContentType(type)) {
        return (await load()).fetch(request, options)
      }
      let parsedBody: unknown
      try {
        parsedBody = await readJson(request, options)
      } catch {
        return error(400, -32700, 'Parse error: Invalid JSON')
      }
      if (parsedBody === undefined) return error(413, -32000, stream
        ? `Payload Too Large: Request body must not exceed ${maxBytes} bytes` : 'Request body too large')
      if (service.lifetime.signal.aborted) return new Response(null, { status: 503 })
      const version = request.headers.get('mcp-protocol-version')
      const simple = !stream && (accept === null || accept === '*/*' || accept.toLowerCase() === 'application/json')
      const legacy = version === null || legacyVersions.has(version)
      if ((both || simple) && (legacy || (await loadSdk()).simpleModern(request, parsedBody))) {
        const mode = !legacy ? 'modern' : stream ? 'stream' : 'json'
        const response = plainCall(service, request, parsedBody, mode, options?.authInfo)
        if (response) return response
      }
      return (await load()).fetch(request, { ...options, parsedBody })
    },
    async close() {
      if (sdk) await (await sdk).close()
    },
  }
}
