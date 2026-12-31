import { MCPServer } from '@mastra/mcp'
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'

export function mastra({ info, names, run, typed, echo }) {
  const schema = z.strictObject(echo ? { message: z.string() } : typed ? { value: z.number().int() } : {})
  const tools = Object.fromEntries(
    names.map((name) => [
      name,
      createTool({
        id: name,
        description: name,
        inputSchema: schema,
        execute: (input) => run(input),
      }),
    ]),
  )
  const mcp = new MCPServer({
    ...info,
    id: info.name,
    legacy: 'stateless',
    tools,
    toolResult: {
      transform({ output, result }) {
        return { ...result, structuredContent: output }
      },
    },
  })
  return {
    handler: (req, res) =>
      mcp.startHTTP({
        url: new URL(req.url, 'http://' + req.headers.host),
        req,
        res,
        httpPath: '/mcp',
      }),
    close: () => mcp.close(),
  }
}
