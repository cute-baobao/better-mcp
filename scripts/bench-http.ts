import { execFileSync } from 'node:child_process'
import { setImmediate } from 'node:timers/promises'
import { parseArgs } from 'node:util'

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    calls: { type: 'string', default: '10000' },
    tools: { type: 'string', default: '1' },
    bytes: { type: 'string', default: '0' },
    gc: { type: 'boolean', default: false },
    json: { type: 'boolean', default: false },
  },
})
const [mode] = positionals
const modes = ['call', 'sdk', 'fetch', 'json', 'parsed', 'modern']
const count = Number(values.calls)
const tools = Number(values.tools)
const bytes = Number(values.bytes)
if (![count, tools, bytes].every(Number.isSafeInteger) || count < 1 || tools < 1 || bytes < 0 ||
    positionals.length > 1 || (mode && !modes.includes(mode))) {
  throw new Error('npm run bench:http -- [call|sdk|fetch|json|parsed|modern] [--calls N] [--tools N] [--bytes N] [--gc]')
}

if (!mode) {
  // Keep the SDK and each transport in their own process, with a fresh heap.
  for (const name of modes) {
    execFileSync(process.execPath, [...process.execArgv, process.argv[1]!, name, ...process.argv.slice(2)], { stdio: 'inherit' })
  }
} else {
  const padding = 'x'.repeat(bytes)
  const read = () => bytes ? { count: 0, padding } : { count: 0 }
  const names = Array.from({ length: tools }, (_, i) => i === 0 ? 'read' : 'unused' + i)
  const modern = mode === 'modern'
  const json = mode === 'json' || mode === 'parsed'
  const version = '2026-07-28'
  const headers = {
    'content-type': 'application/json',
    accept: json ? 'application/json' : 'application/json, text/event-stream',
    ...(modern && { 'mcp-protocol-version': version, 'mcp-method': 'tools/call', 'mcp-name': 'read' }),
  }
  const params = {
    name: 'read', arguments: {},
    ...(modern && { _meta: {
      'io.modelcontextprotocol/protocolVersion': version,
      'io.modelcontextprotocol/clientInfo': { name: 'bench', version: '1' },
      'io.modelcontextprotocol/clientCapabilities': {},
    } }),
  }
  const mcp = mode === 'sdk' ? undefined : (await import('@redbao/better-mcp')).defineMcp({
    name: 'demo', tools: Object.fromEntries(names.map(name => [name, read])),
    http: { responseMode: json ? 'json' : 'auto' },
  })
  async function rawSdk() {
    const { createMcpHandler, McpServer } = await import('@modelcontextprotocol/server')
    const { strictObject } = await import('zod')
    const inputSchema = strictObject({})
    return createMcpHandler(() => {
      const sdk = new McpServer({ name: 'demo', version: '0.0.1' })
      for (const name of names) sdk.registerTool(name, { inputSchema }, () => {
        const result = read()
        return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result }
      })
      return sdk
    })
  }
  const server = mcp ?? await rawSdk()
  const url = 'http://localhost/mcp'
  if (!values.json) {
    console.log(process.version, process.platform, process.arch, { mode, count, tools, bytes, gc: values.gc })
    console.log('calls\tcalls/s\tRSS MiB\tpeak MiB\theap MiB')
  }
  const mib = (n: number) => (n / 1048576).toFixed(1)
  let start = performance.now()
  function sample(i: number, label = String(i)) {
    const elapsed = performance.now() - start
    const { rss, heapUsed } = process.memoryUsage()
    const peakRss = process.resourceUsage().maxRSS * 1024
    const rps = Math.round(i * 1000 / elapsed)
    if (!values.json) console.log([label, rps, mib(rss), mib(peakRss), mib(heapUsed)].join('\t'))
    else if (i === count && label !== 'GC') {
      console.log(JSON.stringify({ mode, count, tools, bytes, rps, rss, peakRss, heapUsed }))
    }
  }
  try {
    if (values.gc) global.gc?.()
    sample(0)
    start = performance.now()
    for (let i = 1; i <= count; i++) {
      if (mode === 'call') {
        if ((await mcp!.call('read')).count !== 0) throw new Error('Unexpected local result')
      } else {
        const message = { jsonrpc: '2.0', id: i, method: 'tools/call', params }
        const response = mode === 'parsed'
          ? await mcp!.fetchParsed(new Request(url, { method: 'POST', headers }), message)
          : await server.fetch(new Request(url, { method: 'POST', headers, body: JSON.stringify(message) }))
        const body = await response.text()
        const type = json || modern ? 'application/json' : 'text/event-stream'
        if (!response.ok || !response.headers.get('content-type')?.startsWith(type) ||
            !body.includes('"structuredContent":{"count":0')) throw new Error('Unexpected ' + mode + ' response')
      }
      if (i % 1000 === 0 || i === count) {
        await setImmediate()
        if (values.gc) global.gc?.()
        sample(i)
      }
    }
    if (!values.gc && global.gc) {
      global.gc()
      sample(count, 'GC')
    }
  } finally {
    await server.close()
  }
}
