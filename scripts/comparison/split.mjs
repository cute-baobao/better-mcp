// Keep the same 16 in-flight requests. Only vary the number of local load generators.
import { fork } from 'node:child_process'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { appendFileSync, existsSync, writeFileSync } from 'node:fs'
import { spawn } from './common.mjs'

const receive = (child) =>
  new Promise((resolve, reject) => {
    const fail = () => {
      child.off('message', done)
      reject(Error('Child stopped early'))
    }
    const done = (result) => {
      child.off('exit', fail)
      resolve(result)
    }
    child.once('message', done)
    child.once('exit', fail)
  })
async function client([url, worker, workers, calls, seed]) {
  const k = 16 / workers
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }
  let id = seed
  async function call() {
    const current = ++id
    const body = JSON.stringify({
      jsonrpc: '2.0',
      id: current,
      method: 'tools/call',
      params: { name: 'read0', arguments: {} },
    })
    const t = performance.now()
    const res = await fetch(url, { method: 'POST', headers, body })
    assert.equal(res.status, 200)
    const msg = JSON.parse((await res.text()).split('data: ')[1])
    assert.equal(msg.id, current)
    assert.equal(msg.result.structuredContent.count, 0)
    return performance.now() - t
  }
  const run = async (count) => {
    const samples = []
    await Promise.all(
      Array.from({ length: k }, async () => {
        for (let x = 0; x < count / k; x++) samples.push(await call())
      }),
    )
    return samples
  }
  if (worker === 0) await call()
  await run(800 / workers)
  process.send('ready')
  await once(process, 'message')
  const t0 = Number(process.hrtime.bigint()) / 1e6
  const cpu = process.cpuUsage()
  const samples = await run(calls / workers)
  const stats = process.cpuUsage(cpu)
  const t1 = Number(process.hrtime.bigint()) / 1e6
  process.send({ samples, t0, t1, cpu: stats.user + stats.system })
  await once(process, 'disconnect')
}
async function single(target, workers) {
  const calls = 12000
  const children = []
  const exits = []
  const child = (ch) => {
    children.push(ch)
    exits.push(once(ch, 'exit'))
    return ch
  }
  const server = child(spawn(target, 'plain', 10))
  const timer = setTimeout(() => children.forEach((c) => c.kill()), 120000)
  try {
    const { url } = await receive(server)
    const clients = Array.from({ length: workers }, (_, i) =>
      child(fork(import.meta.filename, ['child', url, i, workers, calls, i * 20000].map(String))),
    )
    await Promise.all(clients.map(receive))
    const go = receive(server)
    server.send('go')
    await go
    const done = Promise.all(clients.map(receive))
    for (const c of clients) c.send('go')
    const rows = await done
    const stats = receive(server)
    server.send('stats')
    const details = await stats
    assert.equal(details.measured, calls)
    assert.equal(details.executed, calls + 801)
    const all = rows.flatMap((r) => r.samples).sort((a, b) => a - b)
    assert.equal(all.length, calls)
    const times = rows.map((x) => x.t0)
    const span = Math.max(...rows.map((x) => x.t1)) - Math.min(...times)
    return {
      target,
      workers,
      scenario: 'plain',
      calls,
      concurrency: 16,
      warmup: 800,
      startSkewMs: Math.max(...times) - Math.min(...times),
      rps: (1000 * calls) / span,
      errors: 0,
      p50: all[calls * 0.5 - 1],
      p95: all[calls * 0.95 - 1],
      p99: all[calls * 0.99 - 1],
      ...details,
      serverUs: details.cpuUs / calls,
      clientUs: rows.reduce((v, x) => v + x.cpu, 0) / calls,
    }
  } finally {
    children.forEach((c) => {
      if (c.connected) c.disconnect()
    })
    const codes = await Promise.all(exits)
    clearTimeout(timer)
    assert.ok(codes.every(([code]) => code === 0))
  }
}
if (process.argv[2] === 'child') {
  const [url, ...args] = process.argv.slice(3)
  await client([url, ...args.map(Number)])
} else {
  const file = 'data/' + (process.argv[2] || 'split') + '.jsonl'
  const count = Number(process.argv[3] || 5)
  const targets = (process.argv[4] || 'better,sdk2').split(',')
  assert.ok(!existsSync(file))
  writeFileSync(
    file.replace('.jsonl', '.config.json'),
    JSON.stringify(
      {
        node: process.version,
        targets,
        rounds: count,
        workers: [1, 2],
        concurrency: 16,
        calls: 12000,
        warmup: 800,
      },
      null,
      2,
    ) + '\n',
  )
  for (let i = 0; i < count; i++) {
    for (const target of i % 2 ? [...targets].reverse() : targets) {
      for (const workers of i % 2 ? [2, 1] : [1, 2]) {
        const at = new Date().toISOString()
        const row = await single(target, workers)
        appendFileSync(file, JSON.stringify({ ...row, at, round: i + 1 }) + '\n')
        console.log(i + 1, target, workers, Math.round(row.rps), row.p95.toFixed(2), row.utilization.toFixed(2))
      }
    }
  }
}
