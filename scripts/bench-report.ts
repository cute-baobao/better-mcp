import assert from 'node:assert/strict'
import { execFileSync, fork } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const { values } = parseArgs({ options: {
  child: { type: 'boolean' },
  scenario: { type: 'string' },
  root: { type: 'string', default: '.' },
  baseline: { type: 'string' },
  rounds: { type: 'string', default: '5' },
  calls: { type: 'string', default: '2400' },
} })
const scenarios = ['plain', 'auth', 'sdk']
const concurrency = 16
const calls = Number(values.calls)
assert.ok(Number.isSafeInteger(calls) && calls > 0 && calls % concurrency === 0,
  'HTTP calls must be a positive multiple of 16')
const warmup = Math.max(160, Math.ceil(calls / 15 / concurrency) * concurrency)
const rounds = Number(values.rounds)
assert.ok(Number.isSafeInteger(rounds) && rounds > 0)

async function serve(root: string) {
  const start = performance.now()
  const entry = (path: string) => pathToFileURL(resolve(root, 'dist', path + '.js')).href
  const { defineMcp }: typeof import('@redbao/better-mcp') = await import(entry('index'))
  const { toNodeHandler }: typeof import('@redbao/better-mcp/node') = await import(entry('adapters/node'))
  const { bearer }: typeof import('@redbao/better-mcp/auth') = await import(entry('auth/index'))
  const tools = Object.fromEntries(Array.from({ length: 10 }, (_, i) => ['read' + i, () => ({ count: 0 })]))
  const mcp = defineMcp({
    name: 'bench', tools,
    ...(values.scenario === 'auth' && { auth: bearer(() => ({ user: { id: 'bench' } })) }),
  })
  const server = createServer(toNodeHandler(mcp))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  process.once('disconnect', () => { server.close(); server.closeAllConnections(); void mcp.close() })
  process.on('message', () => {
    global.gc?.()
    process.send!({ heapAfterGc: process.memoryUsage().heapUsed, peakRss: process.resourceUsage().maxRSS * 1024 })
  })
  process.send!({ url: 'http://127.0.0.1:' + address.port + '/mcp', initMs: performance.now() - start })
}

async function sample(root: string, scenario: string) {
  const child = fork(import.meta.filename, ['--child', '--root', root, '--scenario', scenario], {
    execArgv: ['--expose-gc'],
  })
  const exit = once(child, 'exit')
  const receive = async () => (await Promise.race([once(child, 'message'), exit.then(() => {
    throw new Error('Benchmark child exited early')
  })]))[0]
  try {
    const { url, initMs } = await receive() as { url: string; initMs: number }
    const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream',
      ...(scenario === 'auth' && { authorization: 'Bearer benchmark-fixture' }) }
    let id = 0
    async function call(sdk: boolean) {
      const current = ++id
      const body = JSON.stringify({ jsonrpc: '2.0', id: current, method: 'tools/call', params: {
        name: 'read0', arguments: {}, ...(sdk && { _meta: { progressToken: current } }),
      } })
      const start = performance.now()
      const res = await fetch(url, { method: 'POST', headers, body })
      assert.equal(res.status, 200)
      const line = (await res.text()).split('data: ')[1]
      assert.ok(line)
      const message = JSON.parse(line)
      assert.equal(message.id, current)
      assert.equal(message.result.structuredContent.count, 0)
      return performance.now() - start
    }
    async function run(count: number) {
      const samples: number[] = []
      const start = performance.now()
      await Promise.all(Array.from({ length: concurrency }, async () => {
        for (let i = 0; i < count / concurrency; i++) samples.push(await call(scenario === 'sdk'))
      }))
      const rps = count * 1000 / (performance.now() - start)
      samples.sort((a, b) => a - b)
      const percentile = (p: number) => samples[Math.ceil(p * count) - 1]!
      return { rps, p50: percentile(.5), p95: percentile(.95), p99: percentile(.99) }
    }
    const firstMs = await call(false)
    // Do not warm the full SDK in the plain or auth process.
    const firstSdkMs = scenario === 'sdk' ? await call(true) : null
    await run(warmup)
    const latency = await run(calls)
    const stats = receive()
    child.send('stats')
    const { peakRss, heapAfterGc } = await stats as { peakRss: number; heapAfterGc: number }
    return { ...latency, initMs, firstMs, firstSdkMs, peakRss, heapAfterGc, errors: 0 }
  } finally {
    if (child.connected) child.disconnect()
    await exit
  }
}

function revision(root: string) {
  const version = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).version
  const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
  return { version, sha }
}

async function report() {
  const targets = values.baseline ? [values.baseline, values.root] : [values.root]
  const results = targets.map(root => ({ root, ...revision(root), scenarios: Object.fromEntries(
    scenarios.map(name => [name, [] as Awaited<ReturnType<typeof sample>>[]]),
  ) }))
  for (const name of scenarios) {
    for (let i = 0; i < rounds; i++) {
      for (const target of i % 2 ? [...results].reverse() : results) {
        target.scenarios[name]!.push(await sample(target.root, name))
      }
    }
  }
  const reports = results.map(({ version, sha, scenarios }) => ({
    version, sha, scenarios: Object.fromEntries(Object.entries(scenarios).map(([name, data]) => {
      const metrics = Object.keys(data[0]!) as (keyof typeof data[number])[]
      const median = Object.fromEntries(metrics.map(key => {
        const list = data.map(x => x[key]).filter(x => x !== null).sort((a, b) => a - b)
        const mid = Math.floor(list.length / 2)
        return [key, !list.length ? null : list.length % 2 ? list[mid]! : (list[mid]! + list[mid - 1]!) / 2]
      }))
      return [name, { data, median }]
    })),
  }))
  const warnings: string[] = []
  if (reports.length === 2) for (const name of scenarios) {
    const base = reports[0]!.scenarios[name]!.median
    const next = reports[1]!.scenarios[name]!.median
    if (next.rps! < base.rps! * .90) warnings.push(name + ': throughput')
    for (const key of ['p95', 'peakRss']) if (next[key]! > base[key]! * 1.15) warnings.push(name + ': ' + key)
  }
  console.log(JSON.stringify({
    node: process.version, platform: process.platform, arch: process.arch, command: process.argv.slice(2),
    calls, warmup, concurrency, rounds, reports, warnings,
  }, null, 2))
}

if (values.child) await serve(values.root)
else await report()
