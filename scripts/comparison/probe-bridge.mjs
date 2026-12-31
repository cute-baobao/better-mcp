// Timing controls for this finite loopback workload only. No production route uses these.
import { pipeline } from 'node:stream/promises'
import { fetchNode } from './release/package/dist/node-http.js'
import { disconnectSignal } from './release/package/dist/disconnect.js'
import { toWebRequest } from '@modelcontextprotocol/node'

async function drain(stream, res) {
  const reader = stream.getReader()
  const cancel = () => {
    if (!res.writableFinished) void reader.cancel().catch(() => {})
  }
  res.once('close', cancel)
  try {
    while (!res.destroyed) {
      const { done, value } = await reader.read()
      if (done || res.destroyed) break
      if (!res.write(value)) {
        await new Promise((resolve) => {
          const stop = () => {
            res.off('drain', stop)
            res.off('close', stop)
            resolve()
          }
          res.once('drain', stop)
          res.once('close', stop)
          if (res.destroyed) stop()
        })
      }
    }
    if (!res.destroyed) res.end()
  } finally {
    res.off('close', cancel)
    reader.releaseLock()
  }
}

export function experimental(mcp, mode) {
  return async (req, res) => {
    try {
      const response =
        mode === 'better-read'
          ? await mcp.fetch(
              await toWebRequest(req, undefined, { signal: disconnectSignal(res), maxRequestBodySize: 4194304 }),
            )
          : await fetchNode(mcp, req, res)
      if (res.destroyed) return
      res.statusCode = response.status
      response.headers.forEach((value, name) => res.setHeader(name, value))
      if (!response.body) {
        res.end()
        return
      }
      if (mode === 'better-drain') await drain(response.body, res)
      else await pipeline(response.body, res)
    } catch (err) {
      if (!res.destroyed) res.destroy(err)
      throw err
    }
  }
}
