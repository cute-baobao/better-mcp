import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

const root = resolve(process.argv[2] ?? '.')
const seconds = Number(process.argv[3] ?? 900)
assert.ok(Number.isSafeInteger(seconds) && seconds > 0)
const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8' }).trim()
assert.ok(!process.env.DOCKER_HOST || process.env.DOCKER_HOST.startsWith('unix:'))
assert.match(docker('context', 'inspect', '--format', '{{ .Endpoints.docker.Host }}'), /^unix:/)
const name = 'better-mcp-bench-' + randomUUID()
const image = process.env.BENCH_IMAGE ?? 'node:22-bookworm-slim'
const server = `
  import { createServer } from 'node:http'
  import { readFileSync } from 'node:fs'
  import { defineMcp } from './dist/index.js'
  import { toNodeHandler } from './dist/adapters/node.js'
  const tools = Object.fromEntries(Array.from({length: 10}, (_, i) => ['read' + i, () => ({count: 0})]))
  const handler = toNodeHandler(defineMcp({ name: 'bench', tools }))
  createServer((req, res) => {
    if (req.url === '/stats') {
      const read = name => readFileSync('/sys/fs/cgroup/memory.' + name, 'utf8').trim()
      res.end(JSON.stringify({ node: process.version, max: read('max'), peak: read('peak'), events: read('events') }))
    } else handler(req, res)
  }).listen(3000, '0.0.0.0', () => console.log('ready'))
`
const id = docker('run', '--detach', '--memory=128m', '--memory-swap=128m', '--name', name,
  '--read-only', '--cap-drop=ALL', '-p', '127.0.0.1::3000', '-w', '/app',
  ...['dist', 'node_modules'].flatMap(dir => ['-v', root + '/' + dir + ':/app/' + dir + ':ro']),
  image, 'node', '--input-type=module', '-e', server)
let completed = 0
try {
  for (let i = 0; i < 120 && !docker('logs', id).includes('ready'); i++) await wait(250)
  const url = 'http://' + docker('port', id, '3000/tcp')
  const stats = async () => (await fetch(url + '/stats')).json()
  const initial = await stats()
  assert.equal(Number(initial.max), 128 * 1024 * 1024)
  console.log(JSON.stringify({ image: docker('inspect', '--format', '{{.Image}}', id), seconds, initial }))
  const start = performance.now()
  const end = start + seconds * 1000
  let next = start + 60_000
  await Promise.all(Array.from({ length: 16 }, async (_, i) => {
    const body = JSON.stringify({ jsonrpc: '2.0', id: i, method: 'tools/call', params: { name: 'read0' } })
    while (performance.now() < end) {
      const response = await fetch(url + '/mcp', {
        method: 'POST', headers: { accept: 'application/json, text/event-stream', 'content-type': 'application/json' }, body,
      })
      assert.equal(response.status, 200)
      const data = (await response.text()).split('data: ')[1]
      assert.ok(data)
      const message = JSON.parse(data)
      assert.equal(message.id, i)
      assert.equal(message.result.structuredContent.count, 0)
      completed++
      if (performance.now() >= next) {
        next += 60_000
        console.log(JSON.stringify({ completed, elapsed: Math.round((performance.now() - start) / 1000), ...await stats() }))
      }
    }
  }))
  const result = await stats()
  console.log(JSON.stringify({ completed, errors: 0, ...result }))
  assert.match(result.events, /^oom 0$/m)
} finally {
  console.log(JSON.stringify({ completed, killed: docker('inspect', '--format', '{{.State.OOMKilled}}', id) }))
  docker('rm', '-f', id)
}
