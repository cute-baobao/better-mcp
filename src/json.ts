import {
  CallToolRequestSchema, InitializeRequestSchema, JSONRPCNotificationSchema, JSONRPCRequestSchema,
} from '@modelcontextprotocol/core'
import type { AuthInfo } from '@modelcontextprotocol/server'
import { identityOf } from './access.js'
import type { Invocation } from './lifetime.js'
import { failureMessage } from './limits.js'
import { serializeReply } from './result.js'
import { allowed, listTools, type CompiledTool } from './tools.js'
import type { Service } from './transport.js'

// Combine the SDK's two schemas in a single parse. Leave extensions, progress
// metadata and task requests to the SDK before running business validation.
const plain = JSONRPCRequestSchema.extend({
  method: CallToolRequestSchema.shape.method,
  params: CallToolRequestSchema.shape.params.pick({ name: true, arguments: true }).strict(),
})
const modern = JSONRPCRequestSchema.extend({
  method: CallToolRequestSchema.shape.method,
  params: CallToolRequestSchema.shape.params.pick({ name: true, arguments: true, _meta: true }).strict(),
})

const streamHeaders = {
  'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform',
  connection: 'keep-alive', 'x-accel-buffering': 'no',
}
const jsonHeaders = { 'content-type': 'application/json' }

// Only the stateless, tools-only handshake for revisions checked in the
// compatibility suite. The SDK negotiates all other versions and capabilities.
export const legacyVersions = new Set(['2025-03-26', '2025-06-18', '2025-11-25'])

function controlReply(service: Service, body: { method: unknown }, stream: boolean, identity: ReturnType<typeof identityOf>) {
  if (body.method === 'notifications/initialized') {
    const note = JSONRPCNotificationSchema.safeParse(body)
    if (note.success && note.data.params === undefined) return new Response(null, { status: 202 })
    return
  }
  if (body.method !== 'ping' && body.method !== 'tools/list' && body.method !== 'initialize') return
  const rpc = JSONRPCRequestSchema.safeParse(body)
  if (!rpc.success) return
  const { id, method, params } = rpc.data
  let result
  if (method === 'initialize') {
    const init = InitializeRequestSchema.safeParse(rpc.data)
    if (!init.success || !params || Object.keys(params).length !== 3) return
    const { protocolVersion, capabilities } = init.data.params
    if (!legacyVersions.has(protocolVersion) || Object.keys(capabilities).length) return
    result = {
      protocolVersion, capabilities: { tools: { listChanged: false } },
      serverInfo: { name: service.name, version: service.version },
    }
  } else {
    if (params && Object.keys(params).length) return
    result = method === 'ping' ? {} : listTools(service.registry, identity)
  }
  const text = JSON.stringify({ result, jsonrpc: '2.0', id })
  return stream
    ? new Response(`event: message\ndata: ${text}\n\n`, { headers: streamHeaders })
    : new Response(text, { headers: jsonHeaders })
}

export function plainCall(service: Service, request: Request, body: unknown,
  mode: 'json' | 'stream' | 'modern', authInfo?: AuthInfo) {
  if (!body || typeof body !== 'object' || !('method' in body)) return
  const identity = identityOf(authInfo)
  if (service.requiredScopes && !identity?.user) return
  if (body.method !== 'tools/call') {
    if (mode !== 'modern') return controlReply(service, body, mode === 'stream', identity)
    return
  }
  if (mode !== 'modern' && 'params' in body && body.params && typeof body.params === 'object' && '_meta' in body.params) return
  const parsed = (mode === 'modern' ? modern : plain).safeParse(body)
  if (!parsed.success) return
  const { id, params } = parsed.data
  const tool = service.registry.get(params.name)
  // Authorization already ran in protect(). Leave all scope challenges to the SDK.
  if (!tool || tool.requiresHeaders || !allowed(tool, identity)) return
  const invocation = service.lifetime.begin(request.signal)
  const { signal } = invocation
  if (signal.aborted) return new Response(null, { status: 499 })
  const info = mode === 'modern' ? { name: service.name, version: service.version } : undefined
  const reply = execute(tool, id, params.arguments, request, signal, identity, info).finally(invocation.dispose)
  if (mode === 'stream') return streamReply(reply, invocation)
  return new Promise<Response>((resolve, reject) => {
    const abort = () => resolve(new Response(null, { status: 499 }))
    signal.addEventListener('abort', abort, { once: true })
    reply.then(text => {
      if (!signal.aborted) resolve(new Response(text, { headers: jsonHeaders }))
    }).catch(reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

async function execute(tool: CompiledTool, id: string | number, args: unknown,
  request: Request, signal: AbortSignal, identity: ReturnType<typeof identityOf>, info?: { name: string; version: string }) {
  const extra = info && { resultType: 'complete', _meta: { 'io.modelcontextprotocol/serverInfo': info } }
  function failure(text: string) {
    return JSON.stringify({ result: { content: [{ type: 'text', text }], isError: true, ...extra }, jsonrpc: '2.0', id })
  }
  let input
  try {
    input = await tool.validate(args)
  } catch {
    return failure('Input validation failed')
  }
  if (input.issues) {
    const issues = input.issues.map(({ path, message }) => path.length ? `${path.map(String).join('.')}: ${message}` : message)
    return failure(`Input validation error: Invalid arguments for tool ${tool.name}: ${issues.join(', ')}`)
  }
  try {
    const result = await tool.run(input.value, { request, signal, ...identity })
    if (signal.aborted) return ''
    return serializeReply(id, result, extra, tool.output)
  } catch (error) {
    return failure(failureMessage(tool.name, error))
  }
}

// A plain stateless call has one result and no progress metadata. Return the
// headers immediately, keep slow calls alive and propagate consumer cancellation.
const encoder = new TextEncoder()
function streamReply(reply: Promise<string>, { signal, abort }: Invocation) {
  let cancelled = false
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const timer = setInterval(() => {
        if ((controller.desiredSize ?? 0) > 0) controller.enqueue(encoder.encode(': keepalive\n\n'))
      }, 15_000)
      timer.unref?.()
      const finish = () => {
        clearInterval(timer)
        signal.removeEventListener('abort', finish)
        if (!cancelled) controller.close()
      }
      signal.addEventListener('abort', finish, { once: true })
      if (signal.aborted) finish()
      void reply.then(text => {
        if (signal.aborted) return
        controller.enqueue(encoder.encode(`event: message\ndata: ${text}\n\n`))
        finish()
      }, () => {
        if (!signal.aborted) finish()
      })
    },
    cancel(reason) { cancelled = true; abort(reason) },
  })
  return new Response(stream, { headers: streamHeaders })
}
