import { createServer } from 'node:http'
import { once } from 'node:events'
import { localhostAllowedHostnames, validateHostHeader } from '@modelcontextprotocol/server'
import { toNodeHandler } from './adapters/node.js'

export async function listen(port: number, fetch: (request: Request) => Promise<Response>) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new RangeError('listen(port) requires an integer from 0 through 65535')
  }
  const allowedHosts = localhostAllowedHostnames()
  const handle = toNodeHandler({ fetch })
  const server = createServer((req, res) => {
    if (!validateHostHeader(req.headers.host, allowedHosts).ok) {
      res.writeHead(403).end()
      return
    }
    if (req.url?.split('?', 1)[0] !== '/mcp') {
      res.writeHead(404).end()
      return
    }
    void handle(req, res)
  })

  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Expected a TCP listener')
  return {
    url: `http://127.0.0.1:${address.port}/mcp`,
    close() {
      return new Promise<void>((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve())
        server.closeAllConnections()
      })
    },
  }
}
