import { defineEventHandler, fromWebHandler } from 'h3'
import { disconnectSignal } from '../disconnect.js'
import type { McpHttpHandler } from '../index.js'

// H3 v1 exposes an IncomingMessage, v2 exposes a Web Request.
type NuxtHandler = (event: { req: object; context: object }) => Promise<Response>

/** Default-export this handler from server/api/mcp.ts in Nuxt. */
export function toNuxtHandler(mcp: McpHttpHandler): NuxtHandler {
  return defineEventHandler(event => fromWebHandler(request => {
    if ('bodyUsed' in event.req || event.web?.request) return mcp.fetch(request)

    // On Node, H3 v1 builds a Web Request without a client-disconnect signal.
    const signal = AbortSignal.any([request.signal, disconnectSignal(event.node.res)])
    return mcp.fetch(new Request(request, { signal }))
  })(event)) as NuxtHandler
}
