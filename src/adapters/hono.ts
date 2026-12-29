import type { McpHttpHandler } from '../index.js'

type HonoContext = {
  req: {
    raw: Request
    arrayBuffer(): Promise<ArrayBuffer>
  }
}

/** Mount with app.all('/mcp', toHonoHandler(mcp)). */
export function toHonoHandler(mcp: McpHttpHandler) {
  return async ({ req }: HonoContext) => {
    const request = req.raw
    if (!request.bodyUsed || request.method !== 'POST') return mcp.fetch(request)

    // Hono caches bodies read through c.req.json(), c.req.text(), etc.
    const body = await req.arrayBuffer().catch(() => null)
    if (body === null) return new Response('MCP request body unavailable', { status: 400 })
    return mcp.fetch(new Request(request, { body }))
  }
}
