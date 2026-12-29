import type { IncomingMessage, ServerResponse } from 'node:http'
import type { McpHttpHandler } from '../index.js'
import { fetchNode } from '../node-http.js'

type FastifyRequest = {
  raw: IncomingMessage
  originalUrl: string
  protocol: string
  body?: unknown
}

type FastifyReply = {
  raw: ServerResponse
  send(response: Response): unknown
}

/** Fastify parses JSON before the handler and streams Response bodies through reply.send(). */
export function toFastifyHandler(mcp: McpHttpHandler) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const response = await fetchNode(mcp, request.raw, reply.raw, request)
    return reply.send(response)
  }
}
