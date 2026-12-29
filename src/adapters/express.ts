import type { IncomingMessage, ServerResponse } from 'node:http'
import type { McpHttpHandler } from '../index.js'
import { dispatch } from '../node-http.js'

type ExpressRequest = IncomingMessage & {
  originalUrl: string
  protocol: string
  body?: unknown
}

/** Works before or after express.json(), including inside a mounted Router. */
export function toExpressHandler(mcp: McpHttpHandler) {
  return (req: ExpressRequest, res: ServerResponse, next: (error: unknown) => void) =>
    dispatch(mcp, req, res, req).catch(next)
}
