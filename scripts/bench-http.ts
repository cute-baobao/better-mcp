import { execFileSync } from 'node:child_process'
import { setImmediate } from 'node:timers/promises'
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { defineMcp } from '@redbao/better-mcp'

// Use a fresh process per sample series so V8 cannot reuse another mode's heap.
const modes = ['call', 'sdk', 'fetch', 'json']
const mode = process.argv[2]
if (!mode) {
  console.log(process.version, process.platform, process.arch, ...process.execArgv)
  console.log('mode\tcalls\tRSS MiB\theap MiB (after GC)')
  for (const name of modes) {
    execFileSync(process.execPath, [...process.execArgv, process.argv[1]!, name], { stdio: 'inherit' })
  }
} else {
  if (!modes.includes(mode) || !global.gc) throw new Error('Use npm run bench:http [-- call|sdk|fetch|json]')
  const read = () => ({ count: 0 })
  const inputSchema = z.strictObject({})
  const server = mode === 'sdk' ? createMcpHandler(() => {
    const sdk = new McpServer({ name: 'demo', version: '0.0.1' })
    sdk.registerTool('read', { inputSchema }, () => {
      const result = read()
      return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result }
    })
    return sdk
  }) : defineMcp({ name: 'demo', tools: { read }, http: { responseMode: mode === 'json' ? 'json' : 'auto' } })

  try {
    for (let i = 0; i <= 10_000; i++) {
      if (i % 1000 === 0) {
        await setImmediate()
        global.gc()
        const { rss, heapUsed } = process.memoryUsage()
        console.log([mode, i, Math.round(rss / 1048576), Math.round(heapUsed / 1048576)].join('\t'))
      }
      if (i === 10_000) break
      if (mode === 'call' && 'call' in server) {
        if ((await server.call('read')).count !== 0) throw new Error('Unexpected local result')
        continue
      }
      const response = await server.fetch(new Request('http://localhost/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: i, method: 'tools/call', params: { name: 'read', arguments: {} } }),
      }))
      const body = await response.text()
      const type = mode === 'json' ? 'application/json' : 'text/event-stream'
      if (!response.ok || !response.headers.get('content-type')?.startsWith(type) ||
          !body.includes('"structuredContent":{"count":0}')) throw new Error('Unexpected ' + mode + ' response')
    }
  } finally {
    await server.close()
  }
}
