import { z } from 'zod'
export async function other({ target, info, names, execute, typed, echo }) {
  const schema = z.strictObject(echo ? { message: z.string() } : typed ? { value: z.number().int() } : {})
  if (target === 'tmcp') {
    const { McpServer } = await import('tmcp')
    const { ZodJsonSchemaAdapter } = await import('@tmcp/adapter-zod')
    const { HttpTransport } = await import('@tmcp/transport-http')
    const mcp = new McpServer(info, {
      adapter: new ZodJsonSchemaAdapter(),
      capabilities: { tools: { listChanged: false } },
    })
    for (const name of names) mcp.tool({ name, description: name, schema }, execute)
    const transport = new HttpTransport(mcp, { allowedOrigins: [] })
    return { fetch: (request) => transport.respond(request) }
  }
  const { FastMCP, ToolResult } = await import('@prefecthq/fastmcp-ts/server')
  const mcp = new FastMCP({ ...info, stateless: true })
  for (const name of names)
    mcp.tool({ name, description: name, input: schema }, async (input) => new ToolResult(await execute(input)))
  return { fetch: (request) => mcp.fetch(request) }
}
