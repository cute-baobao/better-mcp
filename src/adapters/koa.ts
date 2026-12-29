import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import type { McpHttpHandler } from '../index.js'
import { fetchNode } from '../node-http.js'

type KoaContext = {
  req: IncomingMessage
  res: ServerResponse
  originalUrl: string
  protocol: string
  request: object
  status: number
  body: unknown
  set(name: string, value: string): void
}

/** Register on a Koa router or in a path-scoped middleware. */
export function toKoaHandler(mcp: McpHttpHandler) {
  return async (ctx: KoaContext) => {
    const response = await fetchNode(mcp, ctx.req, ctx.res, {
      originalUrl: ctx.originalUrl,
      protocol: ctx.protocol,
      body: 'body' in ctx.request ? ctx.request.body : undefined,
    })
    ctx.body = response.body ? Readable.from(response.body) : null
    ctx.status = response.status
    response.headers.forEach((value, name) => ctx.set(name, value))
  }
}
