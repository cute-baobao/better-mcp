import {
  classifyInboundRequest, CLIENT_CAPABILITIES_META_KEY, CLIENT_INFO_META_KEY, PROTOCOL_VERSION_META_KEY,
  createMcpHandler, isJsonContentType, isLegacyRequest, legacyStatelessFallback, McpServer, requireScopes,
  WebStandardStreamableHTTPServerTransport, type McpHandlerRequestOptions, type McpServerFactory,
} from '@modelcontextprotocol/server'
import { identityOf } from './access.js'
import { failureMessage } from './limits.js'
import { encodeResult } from './result.js'
import type { Service } from './transport.js'
import { allowed, listTools, type CompiledTool } from './tools.js'

export { isJsonContentType, OAuthError, OAuthErrorCode,
  bearerAuthChallengeResponse } from '@modelcontextprotocol/server'

// Keep the SDK's classifier authoritative. Only the exact, header-matched
// envelope for this revision can use the stateless single-result path.
export function simpleModern(request: Request, body: unknown) {
  const protocolVersionHeader = request.headers.get('mcp-protocol-version')
  const mcpMethodHeader = request.headers.get('mcp-method')
  const mcpNameHeader = request.headers.get('mcp-name')
  if (protocolVersionHeader !== '2026-07-28' || mcpMethodHeader !== 'tools/call' || !mcpNameHeader) return false
  const route = classifyInboundRequest({
    httpMethod: request.method, body, protocolVersionHeader, mcpMethodHeader, mcpNameHeader,
  })
  if (route.kind !== 'modern' || route.messageKind !== 'request' ||
      route.classification.revision !== protocolVersionHeader || route.message.method !== mcpMethodHeader ||
      route.message.params?.name !== mcpNameHeader) return false
  const meta = route.message.params._meta
  return !!meta && Object.keys(meta).every(key => key === PROTOCOL_VERSION_META_KEY ||
    key === CLIENT_INFO_META_KEY || key === CLIENT_CAPABILITIES_META_KEY)
}

// A stateless HTTP exchange only needs handlers for the named tools. Keep
// discovery independent of that selection and register everything for stdio.
function calledTools({ registry }: Service, parsedBody: unknown) {
  const calls = new Set<CompiledTool>()
  for (const message of Array.isArray(parsedBody) ? parsedBody : [parsedBody]) {
    if (message?.method !== 'tools/call') continue
    const tool = registry.get(message.params?.name)
    if (tool) calls.add(tool)
  }
  return calls
}

export function createFactory({ name, version, registry, lifetime, requiredScopes }: Service,
  calls?: Iterable<CompiledTool>): McpServerFactory {
  return ({ requestInfo: request, authInfo, era }) => {
    if (requiredScopes && (!request || !authInfo?.extra?.user)) throw new Error('Missing authenticated HTTP request')
    const identity = identityOf(authInfo)
    const server = new McpServer({ name, version }, { capabilities: { tools: { listChanged: false } } })
    let selected = calls
    if (era === 'modern' && request) {
      const method = request.headers.get('mcp-method')
      const target = registry.get(request.headers.get('mcp-name') ?? '')
      // The SDK validates modern headers against the body before the factory.
      // An encoded name may need the full registry for SDK decoding.
      if (method === 'tools/call' && target) selected = [target]
      if (method === 'tools/list') selected = []
    }
    for (const tool of selected ?? registry.values()) {
      if (tool.scopes[0] && !allowed(tool, identity)) {
        // Let both SDK transports issue a 403 before validation, without registering the business handler.
        server.registerTool(tool.name, {
          scopeChallenge: requireScopes(tool.scopes[0], ...tool.scopes.slice(1),
            ...(requiredScopes ?? []).filter(scope => !tool.scopes.includes(scope))),
        }, () => ({ isError: true, content: [] }))
        continue
      }
      server.registerTool(tool.name, {
        inputSchema: tool.wireSchema,
        ...tool.metadata,
      }, async (input, { mcpReq }) => {
        const invocation = request ? lifetime.begin(mcpReq.signal, request.signal) : lifetime.begin(mcpReq.signal)
        const { signal } = invocation
        try {
          const result = await tool.run(input, request ? { request, signal, ...identity } : { signal })
          return encodeResult(result, tool.output)
        } catch (error) {
          return { isError: true, content: [{ type: 'text', text: failureMessage(tool.name, error) }] }
        } finally {
          invocation.dispose()
        }
      })
    }
    if (selected || requiredScopes) {
      server.server.setRequestHandler('tools/list', () => listTools(registry, identity))
    }
    return server
  }
}

// Only adapt simple legacy clients. Leave the original request intact for auth and tool context.
function acceptJson(request: Request) {
  const accept = request.headers.get('accept')?.toLowerCase()
  if (accept !== undefined && accept !== '*/*' && accept !== 'application/json') return request
  const headers = new Headers(request.headers)
  headers.set('accept', 'application/json, text/event-stream')
  // Only the transport reads this header view. The tool already listens to the original signal.
  return new Request(request.url, { method: 'POST', headers })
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

export function createSdkHandler(service: Service, mode: 'auto' | 'json') {
  const handler = createMcpHandler(createFactory(service), mode === 'auto' ? {} : { legacy: 'reject', responseMode: 'json' })
  return {
    close: handler.close,
    async fetch(request: Request, options?: McpHandlerRequestOptions) {
      if (options?.parsedBody !== undefined && await isLegacyRequest(request, options.parsedBody)) {
        const factory = createFactory(service, calledTools(service, options.parsedBody))
        return mode === 'auto' ? legacyStatelessFallback(factory)(request, options) : legacyJson(factory, request, options)
      }
      return handler.fetch(request, options)
    },
  }
}
