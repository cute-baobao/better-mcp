import { Hono } from 'hono'
import { toHonoHandler } from '@redbao/better-mcp/hono'
import { mcp } from './mcp.ts'

const app = new Hono()
app.all('/mcp', toHonoHandler(mcp))

export default app
