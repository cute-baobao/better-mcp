import { protect, scopesOf } from './access.js'
import { DefinitionError, definitions } from './definition.js'
import type { AuthPlugin, BaseContext, HttpOptions } from './index.js'
import { encodeResult } from './result.js'
import { Lifetime } from './lifetime.js'
import { createHttpHandler } from './transport.js'
import { compileTools, type ContextFactory } from './tools.js'

type Configuration = {
  name: string
  version?: string
  http?: HttpOptions
  tools: unknown
  middleware?: unknown
  auth?: AuthPlugin<object>
  context?(ctx: BaseContext): ReturnType<ContextFactory>
}

export function createServer({ name, version = '0.0.1', tools, context, auth, http, middleware }: Configuration) {
  if (typeof name !== 'string' || !name.trim()) throw new TypeError('A server name is required')
  if (typeof version !== 'string' || !version.trim()) throw new TypeError('Invalid server version')
  if (context !== undefined && typeof context !== 'function') throw new TypeError('Invalid context factory')
  const registry = compileTools(tools, context, middleware)
  const requiredScopes = auth && scopesOf(auth.requiredScopes)
  for (const tool of registry.values()) {
    if (!auth && tool.scopes.length) {
      throw new DefinitionError('AUTH_REQUIRED', tool.name,
        `Tool "${tool.name}" declares scopes but no auth plugin is configured`)
    }
  }
  const lifetime = new Lifetime()

  const service = { name, version, registry, lifetime, requiredScopes }
  const handler = createHttpHandler(service, http)
  const dispatch = auth === undefined ? handler.fetch : protect(auth, handler)
  async function handle(request: Request, supplied?: { parsedBody: unknown }) {
    if (lifetime.signal.aborted) return new Response(null, { status: 503 })
    const origin = request.headers.get('origin')
    if (origin !== null && origin !== new URL(request.url).origin) {
      return new Response('Forbidden origin', { status: 403 })
    }
    if (request.method !== 'POST') {
      return new Response(null, { status: 405, headers: { Allow: 'POST' } })
    }
    return dispatch(request, supplied)
  }

  const fetch = (request: Request) => handle(request)
  let listener: Promise<{ close(): Promise<void> }> | undefined
  let stdio: Promise<{ close(): Promise<void> }> | undefined
  let url: string | undefined
  let closing: Promise<void> | undefined

  const server = {
    async call(toolName: string, input?: unknown) {
      lifetime.signal.throwIfAborted()
      if (auth) throw new Error('Authentication requires an HTTP request. Use mcp.fetch() instead of mcp.call().')
      const tool = registry.get(toolName)
      if (!tool) throw new Error(`Unknown MCP tool "${toolName}"`)
      const invocation = lifetime.begin()
      try {
        const result = await tool.run(await tool.parse(input), { signal: invocation.signal })
        if (tool.output) encodeResult(result, tool.output)
        return result
      } finally {
        invocation.dispose()
      }
    },
    fetch,
    fetchParsed: (request: Request, parsedBody: unknown) => handle(request, { parsedBody }),
    get url() { return url },
    async listen(port: number) {
      lifetime.signal.throwIfAborted()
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
      lifetime.signal.throwIfAborted()
      if (auth) throw new Error('Authentication requires an HTTP request. Use HTTP instead of stdio.')
      if (stdio) throw new Error('This MCP server already owns stdio')
      stdio = Promise.all([import('./sdk.js'), import('@modelcontextprotocol/server/stdio')])
        .then(([{ createFactory }, sdk]) => sdk.serveStdio(createFactory(service)))
      try {
        await stdio
      } catch (error) {
        stdio = undefined
        throw error
      }
    },
    close() {
      if (!closing) {
        lifetime.close()
        closing = Promise.all([
          handler.close(),
          listener?.then(handle => handle.close(), () => undefined),
          stdio?.then(handle => handle.close(), () => undefined),
        ]).then(() => { url = undefined })
      }
      return closing
    },
  }
  definitions.set(server, { authenticated: !!auth, registry })
  return server
}
