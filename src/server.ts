import { McpServer, requireScopes, type McpServerFactory, type Tool } from '@modelcontextprotocol/server'
import { protect, scopesOf } from './access.js'
import type { AuthPlugin, BaseContext, HttpOptions } from './index.js'
import { createHttpHandler } from './transport.js'
import { encodeResult } from './result.js'
import { compileTools, type ContextFactory } from './tools.js'

type Configuration = {
  name: string
  version?: string
  http?: HttpOptions
  tools: unknown
  auth?: AuthPlugin<object>
  context?(ctx: BaseContext): ReturnType<ContextFactory>
}

export function createServer({ name, version = '0.0.1', tools, context, auth, http }: Configuration) {
  if (typeof name !== 'string' || !name.trim()) throw new TypeError('A server name is required')
  if (typeof version !== 'string' || !version.trim()) throw new TypeError('Invalid server version')
  if (context !== undefined && typeof context !== 'function') throw new TypeError('Invalid context factory')
  const registry = compileTools(tools, context)
  const requiredScopes = scopesOf(auth?.requiredScopes)
  for (const tool of registry.values()) {
    if (!auth && tool.scopes.length) throw new TypeError(`Tool "${tool.name}" declares scopes but no auth plugin is configured`)
  }
  const shutdown = new AbortController()

  const factory: McpServerFactory = ({ requestInfo: request, authInfo }) => {
    if (auth && (!request || !authInfo?.extra?.user)) throw new Error('Missing authenticated HTTP request')
    const identity = authInfo && { user: authInfo.extra?.user, scopes: Object.freeze([...authInfo.scopes]) }
    const server = new McpServer({ name, version }, { capabilities: { tools: { listChanged: false } } })
    const visible: Tool[] | undefined = auth ? [] : undefined
    for (const tool of registry.values()) {
      if (identity && tool.scopes[0] && !tool.scopes.every(scope => identity.scopes.includes(scope))) {
        // Let both SDK transports issue a 403 before validation, without registering the business handler.
        server.registerTool(tool.name, {
          scopeChallenge: requireScopes(tool.scopes[0], ...tool.scopes.slice(1),
            ...requiredScopes.filter(scope => !tool.scopes.includes(scope))),
        }, () => ({ isError: true, content: [] }))
        continue
      }
      visible?.push(tool.definitionForList)
      server.registerTool(tool.name, {
        inputSchema: tool.wireSchema,
        ...tool.metadata,
      }, async (input, { mcpReq }) => {
        const signals = [shutdown.signal, mcpReq.signal]
        if (request) signals.push(request.signal)
        const signal = AbortSignal.any(signals)
        try {
          const result = await tool.run(input, request ? { request, signal, ...identity } : { signal })
          return encodeResult(result)
        } catch {
          return { isError: true, content: [{ type: 'text', text: `Tool "${tool.name}" failed` }] }
        }
      })
    }
    if (visible && visible.length !== registry.size) {
      server.server.setRequestHandler('tools/list', () => ({ tools: visible }))
    }
    return server
  }

  const handler = createHttpHandler(factory, http)
  const dispatch = auth === undefined ? handler.fetch : protect(auth, handler)
  async function fetch(request: Request) {
    if (shutdown.signal.aborted) return new Response(null, { status: 503 })
    const origin = request.headers.get('origin')
    if (origin !== null && origin !== new URL(request.url).origin) {
      return new Response('Forbidden origin', { status: 403 })
    }
    if (request.method !== 'POST') {
      return new Response(null, { status: 405, headers: { Allow: 'POST' } })
    }
    return dispatch(request)
  }

  let listener: Promise<{ close(): Promise<void> }> | undefined
  let stdio: Promise<{ close(): Promise<void> }> | undefined
  let url: string | undefined
  let closing: Promise<void> | undefined

  return {
    async call(toolName: string, input?: unknown) {
      shutdown.signal.throwIfAborted()
      if (auth) throw new Error('Authentication requires an HTTP request. Use mcp.fetch() instead of mcp.call().')
      const tool = registry.get(toolName)
      if (!tool) throw new Error(`Unknown MCP tool "${toolName}"`)
      const signal = AbortSignal.any([shutdown.signal])
      return tool.run(await tool.parse(input), { signal })
    },
    fetch,
    get url() { return url },
    async listen(port: number) {
      shutdown.signal.throwIfAborted()
      if (listener) throw new Error('This MCP server is already listening')
      const start = import('./http.js').then(http => http.listen(port, fetch))
      listener = start
      try {
        url = (await start).url
      } catch (error) {
        listener = undefined
        throw error
      }
    },
    async stdio() {
      shutdown.signal.throwIfAborted()
      if (auth) throw new Error('Authentication requires an HTTP request. Use HTTP instead of stdio.')
      if (stdio) throw new Error('This MCP server already owns stdio')
      stdio = import('@modelcontextprotocol/server/stdio').then(sdk => sdk.serveStdio(factory))
      try {
        await stdio
      } catch (error) {
        stdio = undefined
        throw error
      }
    },
    close() {
      if (!closing) {
        shutdown.abort()
        closing = Promise.all([
          handler.close(),
          listener?.then(handle => handle.close(), () => undefined),
          stdio?.then(handle => handle.close(), () => undefined),
        ]).then(() => { url = undefined })
      }
      return closing
    },
  }
}
