import type { McpHttpHandler } from '../index.js'

/** Export the named handlers from an App Router route. Stateless GET and DELETE return 405. */
export function toNextJsHandler(mcp: McpHttpHandler) {
  const handle = (request: Request) => mcp.fetch(request)
  return { POST: handle, GET: handle, DELETE: handle }
}
