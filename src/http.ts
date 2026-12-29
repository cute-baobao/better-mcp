import { createServer, type IncomingMessage } from 'node:http'
import { once } from 'node:events'

function isMcpRequest(req: IncomingMessage): req is IncomingMessage & { method: string; url: string } {
  return !!req.method && req.url?.split('?', 1)[0] === '/mcp'
}

export async function listen(port: number, fetch: (request: Request) => Promise<Response>) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new RangeError('listen(port) requires an integer from 0 through 65535')
  }
  // Next.js 14 parses the adapter's private fields even in fetch-only routes.
  // Keep the Node adapter external for webpack, resolved by Node at listen time.
  const { localhostHostValidation, toNodeHandler } = await import(
    /* webpackIgnore: true */ '@modelcontextprotocol/node'
  )
  const validHost = localhostHostValidation()
  const handle = toNodeHandler({ fetch })
  const server = createServer((req, res) => {
    if (!validHost(req, res)) return
    if (!isMcpRequest(req)) {
      res.writeHead(404).end()
      return
    }
    void handle(req, res).catch(() => res.destroy())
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
