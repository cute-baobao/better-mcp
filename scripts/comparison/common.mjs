import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { authHeader, version } from './adapters.mjs'
export const peers = ['better', 'sdk2', 'sdk1', 'fast', 'use', 'hono', 'vercel', 'mastra']
export const v2 = ['better', 'sdk2', 'use', 'vercel', 'mastra']
export function spawn(target, scenario, tools = 10, profile = '') {
  return fork(new URL('./server.mjs', import.meta.url), [target, scenario, '' + tools, profile], {
    env: {
      PATH: process.env.PATH,
      TZ: 'UTC',
      NODE_ENV: 'production',
      NO_COLOR: '1',
      MCP_USE_ANONYMIZED_TELEMETRY: 'false',
      MASTRA_TELEMETRY_DISABLED: '1',
      DO_NOT_TRACK: '1',
      ...(process.env.INSPECT_WIRE === '1' && { INSPECT_WIRE: '1' }),
    },
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    execArgv: ['--expose-gc'],
  })
}
export function request(scenario, id, sdk, name = 'read0', method = 'tools/call') {
  const modern = scenario === 'modern'
  const typed = ['delay', 'typed'].includes(scenario)
  const params =
    method === 'tools/list'
      ? {}
      : method === 'initialize'
        ? {
            protocolVersion: '2025-11-25',
            capabilities: {},
            clientInfo: { name: 'bench', version: '1' },
          }
        : { name, arguments: typed ? { value: id % 97 } : {}, ...(sdk && { _meta: { progressToken: id } }) }
  const headers = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    ...(scenario === 'auth' && { authorization: authHeader }),
  }
  if (modern) {
    headers['mcp-protocol-version'] = version
    headers['mcp-method'] = method
    if (method === 'tools/call') headers['mcp-name'] = name
    params._meta = {
      'io.modelcontextprotocol/protocolVersion': version,
      'io.modelcontextprotocol/clientInfo': { name: 'bench', version: '1' },
      'io.modelcontextprotocol/clientCapabilities': {},
    }
  }
  return { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) }
}
export function decode(text, type, id) {
  if (type === 'application/json') return JSON.parse(text)
  assert.equal(type, 'text/event-stream')
  const replies = text
    .split(/\r?\n\r?\n/)
    .map((part) =>
      part
        .split(/\r?\n/)
        .filter((s) => s.startsWith('data:'))
        .map((s) => s.slice(5).trimStart())
        .join('\n'),
    )
    .filter(Boolean)
    .map((s) => JSON.parse(s))
    .filter((m) => m.id === id)
  assert.equal(replies.length, 1, 'Expected one matching reply')
  return replies[0]
}
export function verify(message, scenario, id) {
  assert.equal(message.jsonrpc, '2.0')
  assert.equal(message.id, id)
  assert.ok(!message.error && !message.result.isError)
  const expected = {
    count: ['typed', 'delay'].includes(scenario) ? id % 97 : 0,
    ...(scenario === 'large' && { padding: 'x'.repeat(16384) }),
  }
  assert.deepEqual(message.result.structuredContent, expected)
  assert.equal(message.result.content.length, 1)
  assert.equal(message.result.content[0].type, 'text')
  assert.equal(message.result.content[0].text, JSON.stringify(expected))
  if (scenario === 'modern') assert.equal(message.result.resultType, 'complete')
}
export async function probe(target, scenario, tools = 10) {
  const child = spawn(target, scenario, tools)
  const exit = once(child, 'exit')
  const timeout = setTimeout(() => child.kill(), 30000)
  const get = async () =>
    Promise.race([
      once(child, 'message').then((r) => r[0]),
      exit.then(() => {
        throw Error('Early exit: ' + target)
      }),
    ])
  const record = { target, scenario, tools }
  try {
    const { url } = await get()
    const send = async (id, method, name, token) => {
      const req = request(scenario, id, scenario === 'sdk' && method === 'tools/call', name, method)
      if (token === null) delete req.headers.authorization
      if (token === false) req.headers.authorization = 'Bearer invalid-fixture'
      const res = await fetch(url, { ...req, signal: AbortSignal.timeout(12000) })
      const text = await res.text()
      const type = res.headers.get('content-type')?.split(';')[0]
      if (token === null || token === false) return res.status
      assert.equal(res.status, 200, 'HTTP ' + res.status + ' ' + text.slice(0, 200))
      const decoded = decode(text, type, id)
      assert.equal(decoded.id, id)
      if (method === 'tools/call') {
        record.type = type
        record.frameBytes = Buffer.byteLength(text)
        record.frame = text.slice(0, 248)
        if (type === 'text/event-stream')
          record.upstreamParser =
            text.split('data: ').length === 2 && JSON.parse(text.split('data: ')[1]).id === id
      }
      return decoded
    }
    if (scenario === 'auth') {
      record.missing = await send(71, 'tools/call', 'read0', null)
      record.invalid = await send(72, 'tools/call', 'read0', false)
      assert.equal(record.missing, 401)
      assert.equal(record.invalid, 401)
    }
    if (scenario === 'plain') {
      const init = await send(1, 'initialize')
      record.version = init.result?.protocolVersion
      assert.ok(record.version)
    }
    const list = await send(2, 'tools/list')
    const names = list.result?.tools?.map((t) => t.name)
    record.listed = names?.length
    assert.deepEqual(names?.sort(), Array.from({ length: tools }, (_, i) => 'read' + i).sort())
    const a = await send(3, 'tools/call', 'read' + (tools - 1))
    verify(a, scenario, 3)
    const b = await send(4, 'tools/call', 'read0')
    verify(b, scenario, 4)
    const stats = get()
    child.send('stats')
    record.executed = (await stats).executed
    assert.equal(record.executed, 2)
    record.ok = true
  } catch (err) {
    record.ok = false
    record.error = err.message.slice(0, 360)
  } finally {
    if (child.connected) child.disconnect()
    const [code] = await exit
    clearTimeout(timeout)
    record.exit = code
    if (code !== 0) record.ok = false
  }
  return record
}
