import { once } from 'node:events'
import { connect } from 'node:net'
import { appendFileSync, existsSync } from 'node:fs'
import assert from 'node:assert/strict'
import { spawn, request, decode } from './common.mjs'
import { quantile } from './aggregate.mjs'
import { performance } from 'node:perf_hooks'
export const queue = ['better', 'sdk2', 'lovable', 'tanstack', 'use', 'tmcp', 'prefect']
export const seq = (a, i) => [...a.slice(i % a.length), ...a.slice(0, i % a.length)]
export const pick = (x) => (x && x !== 'default' ? x.split(',') : queue)
export const dist = (s) => ({
  min: Math.min(...s),
  p25: quantile(s, 0.25),
  p50: quantile(s),
  p75: quantile(s, 0.75),
  p95: quantile(s, 0.95),
  p99: quantile(s, 0.99),
  max: Math.max(...s),
})
export const started = () => ({
  at: new Date().toISOString(),
  node: process.version,
  os: process.platform,
  arch: process.arch,
})
export const file = (name) => {
  const path = 'data/' + name + '.jsonl'
  assert.ok(!existsSync(path), path)
  return (obj) => appendFileSync(path, JSON.stringify(obj) + '\n')
}
export async function check(url, scenario = 'modern') {
  const http = async (method, id) => {
    const req = request(scenario, id, false, 'benchmark_echo', method)
    if (method === 'tools/call') {
      const body = JSON.parse(req.body)
      body.params.arguments = { message: 'hello' }
      req.body = JSON.stringify(body)
    }
    const res = await fetch(url, { ...req, signal: AbortSignal.timeout(12000) })
    const type = res.headers.get('content-type')?.split(';')[0]
    const raw = await res.text()
    assert.equal(res.status, 200, raw.slice(0, 245))
    const message = decode(raw, type, id)
    assert.equal(message.id, id)
    assert.ok(!message.error && !message.result?.isError, raw.slice(0, 300))
    return { res: message.result, bytes: Buffer.byteLength(raw), type }
  }
  const list = await http('tools/list', 1)
  assert.deepEqual(
    list.res.tools.map((t) => t.name),
    ['benchmark_echo'],
  )
  const call = await http('tools/call', 2)
  assert.deepEqual(call.res.structuredContent, { message: 'hello' })
  assert.deepEqual(JSON.parse(call.res.content[0].text), { message: 'hello' })
  return {
    scenario,
    toolSchema: list.res.tools[0].inputSchema,
    callBytes: call.bytes,
    listBytes: list.bytes,
    type: call.type,
  }
}
export async function withServer(target, scenario, tools, work, timeout = 45000) {
  const start = performance.now()
  const child = spawn(target, scenario, tools)
  const exit = once(child, 'exit')
  const fatal = setTimeout(() => child.kill(), timeout)
  try {
    const get = async () =>
      Promise.race([
        once(child, 'message').then((r) => r[0]),
        exit.then(() => {
          throw Error('Early exit: ' + target)
        }),
      ])
    const { url } = await get()
    const stats = () => {
      const got = get()
      child.send('stats')
      return got
    }
    return await work({ url, stats, start })
  } finally {
    if (child.connected) child.disconnect()
    const [code] = await exit
    clearTimeout(fatal)
    assert.equal(code, 0, target)
  }
}
export async function launch({ url, start }) {
  const socket = connect(+new URL(url).port, '127.0.0.1')
  try {
    await once(socket, 'connect')
    return performance.now() - start
  } finally {
    socket.destroy()
  }
}
