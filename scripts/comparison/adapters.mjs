import { createServer } from 'node:http'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'

export const version = '2026-07-28'
export const authHeader = 'Bearer benchmark-fixture'
const user = (token) => (token === 'benchmark-fixture' ? { user: { id: 'bench' } } : null)
function authenticate(req) {
  return user(/^Bearer +([a-zA-Z0-9._~+/-]+=*)$/i.exec(req.headers.authorization ?? '')?.[1])
}
const info = { name: 'bench', version: '0.1.0' }
const loopback = '127.0.0.1'
async function listen(node) {
  node.listen(0, loopback)
  await once(node, 'listening')
  return node.address().port
}
function webHandler(server) {
  return import('@modelcontextprotocol/node').then(({ toNodeHandler }) => toNodeHandler(server))
}

export async function fixture({ target, scenario, tools = 10 }) {
  const auth = scenario === 'auth'
  const echo = scenario === 'echo'
  const typed = scenario === 'delay' || scenario === 'typed'
  const modern = scenario === 'modern'
  const padding = scenario === 'large' ? 'x'.repeat(16384) : ''
  const names = echo ? ['benchmark_echo'] : Array.from({ length: tools }, (_, i) => 'read' + i)
  let executed = 0
  const run = echo
    ? (input) => {
        executed++
        return { message: input.message }
      }
    : (input) => {
        executed++
        const result = padding ? { count: 0, padding } : { count: typed ? input.value : 0 }
        return scenario === 'delay' ? delay(5, result) : result
      }
  const envelope = (value) => ({
    content: [{ type: 'text', text: JSON.stringify(value) }],
    structuredContent: value,
  })
  const execute = (input) => {
    const result = run(input)
    return scenario === 'delay' ? result.then(envelope) : envelope(result)
  }
  const { z } = await import('zod')
  const inputSchema = z.strictObject(echo ? { message: z.string() } : typed ? { value: z.number().int() } : {})
  const register = (server) => {
    for (const name of names) server.registerTool(name, { inputSchema }, execute)
    return server
  }
  let handler, close, port
  let guard = auth
  if (target.startsWith('better')) {
    const { defineMcp } = await import('./release/package/dist/index.js')
    const { toNodeHandler } = await import('./release/package/dist/adapters/node.js')
    const { bearer } = await import('./release/package/dist/auth/index.js')
    const mcp = defineMcp({
      ...info,
      tools: Object.fromEntries(
        names.map((name) => [name, typed || echo ? { input: inputSchema, execute: run } : run]),
      ),
      ...(auth && target !== 'better-guard' && { auth: bearer(user) }),
      ...(scenario === 'json' && { http: { responseMode: 'json' } }),
    })
    guard = auth && target === 'better-guard'
    close = () => mcp.close()
    if (target === 'better-node-sdk') handler = await webHandler(mcp)
    else if (target === 'better-hono' || target === 'better-web') {
      const { getRequestListener } = await import('@hono/node-server')
      if (target === 'better-hono') {
        const { Hono } = await import('hono')
        const { toHonoHandler } = await import('./release/package/dist/adapters/hono.js')
        const app = new Hono()
        app.all('/mcp', toHonoHandler(mcp))
        handler = getRequestListener(app.fetch)
      } else handler = getRequestListener((request) => mcp.fetch(request))
    } else if (target === 'better-drain' || target === 'better-read') {
      const { experimental } = await import('./probe-bridge.mjs')
      handler = experimental(mcp, target)
    } else {
      assert.ok(['better', 'better-guard'].includes(target))
      handler = toNodeHandler(mcp)
    }
  } else if (['tanstack', 'lovable', 'lovable-route'].includes(target)) {
    const { extra } = await import('./addons/targets.mjs')
    handler = await webHandler(await extra({ target, info, names, execute, run, typed, echo }))
  } else if (['tmcp', 'prefect'].includes(target)) {
    const { other } = await import('./extra/targets.mjs')
    handler = await webHandler(await other({ target, info, names, execute, run, typed, echo }))
  } else if (target === 'sdk2-low') {
    const { lowLevel } = await import('./low.mjs')
    const mcp = lowLevel({ info, names, inputSchema, execute })
    close = () => mcp.close()
    handler = await webHandler(mcp)
  } else if (['sdk2', 'sdk2-better', 'sdk2-web'].includes(target)) {
    const { createMcpHandler, McpServer } = await import('@modelcontextprotocol/server')
    const mcp = createMcpHandler(() => register(new McpServer(info)))
    close = () => mcp.close()
    if (target === 'sdk2-better') {
      const { toNodeHandler } = await import('./release/package/dist/adapters/node.js')
      handler = toNodeHandler(mcp)
    } else if (target === 'sdk2-web') {
      const { getRequestListener } = await import('@hono/node-server')
      handler = getRequestListener((request) => mcp.fetch(request))
    } else handler = await webHandler(mcp)
  } else if (target === 'sdk1' || target === 'hono') {
    const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js')
    if (target === 'sdk1') {
      const { StreamableHTTPServerTransport } = await import('@modelcontextprotocol/sdk/server/streamableHttp.js')
      handler = async (req, res) => {
        const mcp = register(new McpServer(info))
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })
        res.on('close', () => {
          void mcp.close()
        })
        await mcp.connect(transport)
        await transport.handleRequest(req, res)
      }
    } else {
      const { Hono } = await import('hono')
      const { StreamableHTTPTransport } = await import('@hono/mcp')
      const { getRequestListener } = await import('@hono/node-server')
      const app = new Hono()
      app.all('/mcp', async (c) => {
        const mcp = register(new McpServer(info))
        const transport = new StreamableHTTPTransport()
        await mcp.connect(transport)
        return transport.handleRequest(c)
      })
      handler = getRequestListener(app.fetch)
    }
  } else if (target === 'use' || target === 'use-node-sdk') {
    const { MCPServer } = await import('mcp-use')
    const mcp = new MCPServer({ ...info, logging: { enabled: false }, legacy: 'stateless' })
    for (const name of names) mcp.tool({ name, description: name, inputSchema }, execute)
    handler = target === 'use' ? (await import('mcp-use/node')).toNodeHandler(mcp) : await webHandler(mcp)
    close = () => mcp.close()
  } else if (target === 'vercel') {
    const { createMcpHandler } = await import('mcp-handler')
    const fetch = createMcpHandler(
      (server) => {
        register(server)
      },
      { serverInfo: info, telemetry: false, verboseLogs: false },
    )
    handler = await webHandler({ fetch: (request) => fetch(request) })
  } else if (target === 'fast') {
    const { FastMCP } = await import('fastmcp')
    const mcp = new FastMCP({
      ...info,
      logger: { debug() {}, info() {}, warn: console.warn, error: console.error },
      ...(auth && {
        authenticate: async (req) => {
          const identity = authenticate(req)
          if (!identity) throw new Response(null, { status: 401 })
          return identity
        },
      }),
    })
    for (const name of names) mcp.addTool({ name, description: name, parameters: inputSchema, execute })
    const reservation = createServer()
    port = await listen(reservation)
    await new Promise((resolve) => reservation.close(resolve))
    await mcp.start({
      transportType: 'httpStream',
      httpStream: {
        port,
        host: loopback,
        stateless: true,
        sseEndpoint: null,
        endpoint: '/mcp',
        enableJsonResponse: scenario === 'json',
      },
    })
    close = () => mcp.stop()
  } else if (target === 'mastra') {
    const { mastra } = await import('./mastra/target.mjs')
    ;({ handler, close } = mastra({ info, names, run, typed, echo }))
  } else throw new Error('Unknown target ' + target)
  let node
  if (handler) {
    const onRequest = handler
    node = createServer(
      guard
        ? (req, res) => {
            const identity = authenticate(req)
            if (!identity) {
              res.writeHead(401).end()
              return
            }
            req.auth = { token: '', clientId: '', scopes: [], extra: identity }
            return onRequest(req, res)
          }
        : onRequest,
    )
    port = await listen(node)
  }
  assert.ok(port)
  return {
    url: 'http://' + loopback + ':' + port + '/mcp',
    stats: () => ({ executed }),
    async close() {
      node?.close()
      node?.closeAllConnections()
      await close?.()
    },
  }
}
