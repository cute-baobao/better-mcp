import { Server, createMcpHandler } from '@modelcontextprotocol/server'
import { z } from 'zod'

// Explicit dispatch control. Use the low-level SDK for the protocol, with a shared
// registry, one async Zod parse and no per-request high-level tool registration.
export function lowLevel({ info, names, inputSchema, execute }) {
  const registry = new Map(names.map((name) => [name, execute]))
  const tools = names.map((name) => ({ name, inputSchema: z.toJSONSchema(inputSchema, { io: 'input' }) }))
  return createMcpHandler(() => {
    const server = new Server(info, { capabilities: { tools: { listChanged: false } } })
    server.setRequestHandler('tools/list', () => ({ tools }))
    server.setRequestHandler('tools/call', async (req) => {
      const call = registry.get(req.params.name)
      if (!call) return { isError: true, content: [{ type: 'text', text: 'Unknown tool' }] }
      const parsed = await inputSchema.safeParseAsync(req.params.arguments ?? {})
      if (!parsed.success) return { isError: true, content: [{ type: 'text', text: 'Invalid input' }] }
      return call(parsed.data)
    })
    return server
  })
}
