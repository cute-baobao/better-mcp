import { mcp } from './mcp.ts'

await mcp.listen(3000)
console.log(`MCP server listening at ${mcp.url}`)

process.once('SIGINT', () => void mcp.close())
process.once('SIGTERM', () => void mcp.close())
