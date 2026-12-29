import type { McpHttpHandler } from '../index.js'
import { commonJson } from '../media.js'

type HonoContext = {
  req: {
    raw: Request
    json?(): Promise<unknown>
    arrayBuffer(): Promise<ArrayBuffer>
  }
}

/** Mount with app.all('/mcp', toHonoHandler(mcp)). */
export function toHonoHandler(mcp: McpHttpHandler) {
  return async ({ req }: HonoContext) => {
    const request = req.raw
    if (!request.bodyUsed || request.method !== 'POST') return mcp.fetch(request)

    // Hono caches bodies read through c.req.json(), c.req.text(), etc.
    if (mcp.fetchParsed && req.json && commonJson(request.headers.get('content-type'))) {
      let parsed: unknown
      try {
        parsed = await req.json()
      } catch {
        return new Response('MCP request body unavailable', { status: 400 })
      }
      return mcp.fetchParsed(request, parsed)
    }
    const body = await req.arrayBuffer().catch(() => null)
    if (body === null) return new Response('MCP request body unavailable', { status: 400 })
    return mcp.fetch(new Request(request, { body }))
  }
}
