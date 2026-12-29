import type { IncomingMessage, ServerResponse } from 'node:http'
import type { McpHttpHandler } from '../index.js'
import { dispatch } from '../node-http.js'

/** Serve a dedicated Node.js HTTP endpoint. The host app owns routing and access control. */
export function toNodeHandler(mcp: McpHttpHandler) {
  return (req: IncomingMessage, res: ServerResponse) => {
    return dispatch(mcp, req, res).catch(() => {
      if (res.headersSent) res.destroy()
      else res.writeHead(500).end()
    })
  }
}
