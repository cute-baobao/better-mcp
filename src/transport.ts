import {
  createMcpHandler, isJsonContentType, isLegacyRequest, readRequestBody,
  WebStandardStreamableHTTPServerTransport, type McpHandlerRequestOptions, type McpServerFactory,
} from '@modelcontextprotocol/server'
import type { HttpOptions } from './index.js'

function error(status: number, code: number, message: string) {
  return Response.json({ jsonrpc: '2.0', id: null, error: { code, message } }, { status })
}

// Only adapt simple legacy clients. Leave the original request intact for auth and tool context.
function acceptJson(request: Request) {
  const accept = request.headers.get('accept')?.toLowerCase()
  if (accept !== undefined && accept !== '*/*' && accept !== 'application/json') return request
  const headers = new Headers(request.headers)
  headers.set('accept', 'application/json, text/event-stream')
  return new Request(request.url, { method: 'POST', headers, signal: request.signal })
}

// createMcpHandler's responseMode only controls modern exchanges. Use the SDK's
// stateless JSON transport for legacy messages, keeping its scope challenges.
async function legacyJson(factory: McpServerFactory, request: Request, options: McpHandlerRequestOptions) {
  const server = await factory({
    era: 'legacy', requestInfo: request, ...(options.authInfo && { authInfo: options.authInfo }),
  })
  try {
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined, enableJsonResponse: true,
    })
    await server.connect(transport)
    const response = await transport.handleRequest(acceptJson(request), options)
    if (!Array.isArray(options.parsedBody) || response.status !== 200 ||
        !isJsonContentType(response.headers.get('content-type'))) return response

    // The SDK unwraps a single reply, even for a batch containing notifications.
    // Keep the serialized payload intact and never double-wrap a batch.
    const body = await response.text()
    const headers = new Headers(response.headers)
    headers.delete('content-length')
    return new Response(body.trimStart().startsWith('{') ? `[${body}]` : body, {
      status: response.status, statusText: response.statusText, headers,
    })
  } finally {
    await server.close()
  }
}

export function createHttpHandler(factory: McpServerFactory, { responseMode = 'auto' }: HttpOptions = {}) {
  if (responseMode === 'auto') return createMcpHandler(factory)
  if (responseMode !== 'json') throw new TypeError('Invalid HTTP responseMode')
  const handler = createMcpHandler(factory, { legacy: 'reject', responseMode })
  return {
    ...handler,
    async fetch(request: Request, options?: McpHandlerRequestOptions) {
      if (!isJsonContentType(request.headers.get('content-type'))) return handler.fetch(request, options)
      // Read once with the SDK's limit and reuse the parsed value for both
      // classification and dispatch, without cloning the body stream.
      let parsedBody: unknown
      try {
        const body = await readRequestBody(request)
        if (body.tooLarge) return error(413, -32000, 'Request body too large')
        parsedBody = JSON.parse(body.text)
      } catch {
        return error(400, -32700, 'Parse error: Invalid JSON')
      }
      const inputs = { ...options, parsedBody }
      if (await isLegacyRequest(request, parsedBody)) {
        return legacyJson(factory, request, inputs)
      }
      return handler.fetch(request, inputs)
    },
  }
}
