import { createMcpHandler, McpServer, type McpServerFactory } from '@modelcontextprotocol/server'
import { encodeResult } from './result.js'
import { compileTools, type ContextFactory } from './tools.js'

type Configuration = {
  name: string
  version?: string
  tools: unknown
  context?: ContextFactory
}

export function createServer({ name, version = '0.0.1', tools, context }: Configuration) {
  if (typeof name !== 'string' || !name.trim()) throw new TypeError('A server name is required')
  if (typeof version !== 'string' || !version.trim()) throw new TypeError('Invalid server version')
  if (context !== undefined && typeof context !== 'function') throw new TypeError('Invalid context factory')
  const registry = compileTools(tools, context)
  const shutdown = new AbortController()

  const factory: McpServerFactory = ({ requestInfo: request }) => {
    const server = new McpServer({ name, version }, { capabilities: { tools: { listChanged: false } } })
    for (const tool of registry.values()) {
      server.registerTool(tool.name, {
        inputSchema: tool.wireSchema,
        ...(tool.description !== undefined && { description: tool.description }),
      }, async (input, { mcpReq }) => {
        const signals = [shutdown.signal, mcpReq.signal]
        if (request) signals.push(request.signal)
        const signal = AbortSignal.any(signals)
        try {
          const result = await tool.run(input, request ? { request, signal } : { signal })
          return encodeResult(result)
        } catch {
          return { isError: true, content: [{ type: 'text', text: `Tool "${tool.name}" failed` }] }
        }
      })
    }
    return server
  }

  const handler = createMcpHandler(factory)
  async function fetch(request: Request) {
    if (shutdown.signal.aborted) return new Response(null, { status: 503 })
    const origin = request.headers.get('origin')
    if (origin !== null && origin !== new URL(request.url).origin) {
      return new Response('Forbidden origin', { status: 403 })
    }
    if (request.method !== 'POST') {
      return new Response(null, { status: 405, headers: { Allow: 'POST' } })
    }
    return handler.fetch(request)
  }

  let listener: Promise<{ close(): Promise<void> }> | undefined
  let stdio: Promise<{ close(): Promise<void> }> | undefined
  let url: string | undefined
  let closing: Promise<void> | undefined

  return {
    async call(toolName: string, input?: unknown) {
      shutdown.signal.throwIfAborted()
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
