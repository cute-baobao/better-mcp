import { definitions } from './definition.js'
import { encodeResult } from './result.js'
import { createService, type Configuration } from './service.js'

export function createServer(config: Configuration) {
  const { auth } = config
  const { service, fetch, fetchParsed, close } = createService(config)
  const { registry, lifetime } = service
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
    fetch, fetchParsed,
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
        closing = Promise.all([
          close(),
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
