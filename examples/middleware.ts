import { defineMcp, ToolError } from '@redbao/better-mcp'
import { audit, rateLimit, trace } from '@redbao/better-mcp/middleware'

const mcp = defineMcp({
  name: 'audit-demo',
  middleware: [trace(), audit(event => { console.error(JSON.stringify(event)) })],
  tools: {
    read: {
      middleware: [rateLimit({ limit: 1, windowMs: 60_000 })],
      execute: (_, ctx) => ({ traceId: ctx.traceId, count: 42 }),
    },
  },
})

try {
  const first = await mcp.call('read')
  try { await mcp.call('read') }
  catch (error) {
    if (!(error instanceof ToolError) || error.code !== 'TOOL_REJECTED') throw error
    console.log(JSON.stringify({ first, second: error.code }))
  }
} finally {
  await mcp.close()
}
