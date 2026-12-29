import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { defineMcp } from '@redbao/better-mcp'
import { textOf } from './assertions.ts'
import { mcp } from '../examples/mcp.ts'

const revisions = ['2025-11-25', '2026-07-28'] as const

async function checkTabletop(transport: StreamableHTTPClientTransport | StdioClientTransport, revision: typeof revisions[number]) {
  const client = new Client({ name: 'test', version: '1.0.0' }, {
    versionNegotiation: { mode: revision === '2025-11-25' ? 'legacy' : { pin: revision } },
  })
  try {
    await client.connect(transport)
    assert.equal(client.getNegotiatedProtocolVersion(), revision)
    assert.deepEqual(client.getServerVersion(), { name: 'tabletop', version: '0.0.1' })
    const { tools } = await client.listTools()
    assert.deepEqual(tools.map(tool => tool.name), ['ping', 'add', 'roll', 'score'])
    assert.deepEqual(tools[0]!.inputSchema.properties, {})
    assert.deepEqual(tools[1]!.inputSchema.required, ['a', 'b'])
    assert.match(tools[2]!.description ?? '', /六面/)
    assert.partialDeepStrictEqual(tools[2]!.inputSchema.properties, { sides: { default: 6 } })
    assert.deepEqual(tools[3]!.inputSchema.required, ['player'])
    const call = (name: string, args: Record<string, unknown> = {}) => client.callTool({ name, arguments: args })
    assert.deepEqual((await call('ping')).content, [{ type: 'text', text: 'pong' }])
    assert.deepEqual((await call('add', { a: 2, b: 3 })).content, [{ type: 'text', text: '5' }])
    assert.match(textOf(await call('roll')), /^[1-6]$/)
    const score = await call('score', { player: 'Ada' })
    assert.deepEqual(score.structuredContent, { player: 'Ada', points: 0, round: 3 })
    assert.deepEqual(score.structuredContent, JSON.parse(textOf(score)))
    const invalid = await call('add', { a: '2', b: 3 })
    assert.equal(invalid.isError, true)
    assert.match(textOf(invalid), /a: Expected number/)
    await assert.rejects(call('rollDice'), { code: -32602 })
  } finally {
    await client.close()
  }
}

for (const revision of revisions) {
  test(`HTTP client can discover and call tools over loopback (${revision})`, { timeout: 10000 }, async () => {
    if (!mcp.url) await mcp.listen(0)
    assert.ok(mcp.url)
    assert.match(mcp.url, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/)
    await checkTabletop(new StreamableHTTPClientTransport(new URL(mcp.url)), revision)
  })

  test(`stdio child can discover and call tools (${revision})`, { timeout: 10000 }, async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL('../examples/stdio.ts', import.meta.url))],
      stderr: 'pipe',
    })
    await checkTabletop(transport, revision)
  })
}

test.after(() => mcp.close())

test('listener validates port, guards host, routes only /mcp and closes the socket', async t => {
  const server = defineMcp({ name: 'local', tools: { ok: () => true } })
  t.after(() => server.close())
  await assert.rejects(server.listen(65536), RangeError)
  const start = server.listen(0)
  await assert.rejects(server.listen(0), /already listening/)
  await start
  assert.ok(server.url)
  const url = new URL(server.url)
  assert.equal((await fetch(new URL('/', url))).status, 404)
  assert.equal((await fetch(url)).status, 405)
  assert.equal((await fetch(url, { headers: { Origin: 'https://example.org' } })).status, 403)
  const { get } = await import('node:http')
  const status = await new Promise((resolve, reject) => {
    get(url, { headers: { Host: 'example.org' } }, res => {
      res.resume()
      resolve(res.statusCode)
    }).on('error', reject)
  })
  assert.equal(status, 403)
  const other = defineMcp({ name: 'other', tools: {} })
  t.after(() => other.close())
  await assert.rejects(other.listen(Number(url.port)), { code: 'EADDRINUSE' })
  await server.close()
  assert.equal(server.url, undefined)
  await other.listen(Number(url.port))
  assert.equal(other.url, url.href)
})

test('close while starting leaves no active listener', async () => {
  const server = defineMcp({ name: 'start', tools: {} })
  await Promise.all([server.listen(0), server.close()])
  assert.equal(server.url, undefined)
})
