import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { maxBytes } from './media.js'
import { disconnectSignal } from './disconnect.js'
import type { McpHttpHandler } from './index.js'

type RequestDetails = {
  originalUrl?: string
  protocol?: string
  body?: unknown
}

function requestBody(req: IncomingMessage, parsed: unknown) {
  if (req.method !== 'POST') return null
  if (parsed === undefined) {
    // Node bounds fixed-length messages. Avoid a per-chunk async iterator
    // when the complete request already fits the transport budget.
    if (Number(req.headers['content-length']) <= maxBytes && !req.headers['transfer-encoding']) {
      return Readable.toWeb(req) as ReadableStream<Uint8Array>
    }
    // Cancelling Readable.toWeb(req) destroys the socket before the client can
    // read a 413. End our iterator and let Node drain the rest of the upload.
    const chunks = req.iterator({ destroyOnReturn: false })
    return new ReadableStream<Uint8Array>({
      async pull(controller) {
        const chunk = await chunks.next()
        if (chunk.done) controller.close()
        else controller.enqueue(chunk.value)
      },
      async cancel() {
        try { await chunks.return?.() }
        finally { req.resume() }
      },
    }, { highWaterMark: 0 })
  }
  return Buffer.isBuffer(parsed) ? new Uint8Array(parsed) : JSON.stringify(parsed)
}

export async function fetchNode(
  mcp: McpHttpHandler,
  req: IncomingMessage,
  res: ServerResponse,
  details: RequestDetails = {},
): Promise<Response> {
  const tls = 'encrypted' in req.socket && req.socket.encrypted
  const protocol = details.protocol ?? (tls ? 'https' : 'http')
  const host = req.headers.host
  const path = details.originalUrl ?? req.url
  if (!host || /[\s@/?#\\]/.test(host) || !path?.startsWith('/') ||
      (protocol !== 'http' && protocol !== 'https')) {
    return new Response('Invalid request URL', { status: 400 })
  }

  const headers = new Headers()
  for (const [key, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) {
      for (const item of value) headers.append(key, item)
    } else if (value !== undefined) headers.set(key, value)
  }

  const url = `${protocol}://${host}${path}`
  if (!URL.canParse(url)) return new Response('Invalid request URL', { status: 400 })
  const parsed = details.body
  const supplied = req.method === 'POST' && parsed !== undefined
  if (supplied) {
    // The framework may have decompressed or rewritten the body before parsing it.
    headers.delete('content-encoding')
    headers.delete('transfer-encoding')
    headers.delete('content-length')
  }
  const init = {
    method: req.method ?? 'GET',
    headers,
    signal: disconnectSignal(res),
    duplex: 'half',
  }
  if (supplied && !Buffer.isBuffer(parsed) && mcp.fetchParsed) {
    return mcp.fetchParsed(new Request(url, init), parsed)
  }
  return mcp.fetch(new Request(url, { ...init, body: requestBody(req, parsed) }))
}

export async function dispatch(
  mcp: McpHttpHandler,
  req: IncomingMessage,
  res: ServerResponse,
  details?: RequestDetails,
): Promise<void> {
  const response = await fetchNode(mcp, req, res, details)
  if (res.destroyed) return
  res.statusCode = response.status
  response.headers.forEach((value, name) => res.setHeader(name, value))
  if (!response.body) {
    res.end()
    return
  }
  try {
    await pipeline(response.body, res)
  } catch (error) {
    if (res.destroyed && error instanceof Error && 'code' in error &&
        (error.code === 'ERR_STREAM_PREMATURE_CLOSE' || error.code === 'ECONNRESET')) return
    throw error
  }
}
