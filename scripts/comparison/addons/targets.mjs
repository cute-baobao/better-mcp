import { z } from 'zod'
export async function extra({ target, info, names, execute, run, typed, echo }) {
  const shape = echo ? { message: z.string() } : typed ? { value: z.number().int() } : {}
  if (target === 'lovable' || target === 'lovable-route') {
    const { defineMcp, defineTool } = await import('@lovable.dev/mcp-js')
    const mcp = defineMcp({
      ...info,
      title: 'Bench',
      instructions: 'Run a read tool.',
      metrics: false,
      tools: names.map((name) =>
        defineTool({ name, title: name, description: name, inputSchema: shape, handler: execute }),
      ),
    })
    if (target === 'lovable-route') {
      const { createTanStackMcpHandler } = await import('@lovable.dev/mcp-js/stacks/tanstack')
      const route = createTanStackMcpHandler(mcp)
      return { fetch: (request) => route({ request }) }
    }
    const { createMcpProtocolHandler } = await import('@lovable.dev/mcp-js/protocols/mcp')
    const fetch = createMcpProtocolHandler(mcp)
    return { fetch: (request) => fetch(request) }
  }
  const { toolDefinition } = await import('@tanstack/ai')
  const { createMCPServer } = await import('@tanstack/ai-mcp/server')
  const inputSchema = z.strictObject(shape)
  const tools = names.map((name) =>
    toolDefinition({ name, description: name, inputSchema }).server((input) => run(input)),
  )
  const srv = createMCPServer({ ...info, tools, sessions: 'stateless' })
  return { fetch: (request) => srv.fetch(request) }
}
