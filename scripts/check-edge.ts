import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { transform } from 'esbuild'
import { bundleEdge } from './edge-bundle.ts'
import { edgeContract, type Send } from './edge-contract.ts'

const { values } = parseArgs({ options: {
  archive: { type: 'string' }, report: { type: 'string' },
  runtimes: { type: 'string', default: 'node,workerd' },
} })
const npm = process.env.npm_execpath
assert.ok(npm, 'Run npm run test:edge')
const cwd = mkdtempSync(join(tmpdir(), 'better-mcp-edge-'))
const compatibilityDate = '2026-12-01'
const compatibilityFlags: string[] = []
const loopback = '127.0.0.1'
const runtimes = values.runtimes.split(',')
const paths: Record<string, string> = {
  workerd: process.env.WORKERD_BIN || 'workerd',
  bun: process.env.BUN_BIN || 'bun',
  deno: process.env.DENO_BIN || 'deno',
}
const results: {
  runtime: string; version: string; passed: string[]
  disconnect?: { tcpReset: boolean; fetchAbort: boolean }
}[] = []

async function disconnectProbe(host: string, send: Send, reset: boolean) {
  const state = async () => (await send('/health')).json()
  const before = await state()
  const headers = { 'content-type': 'application/json', accept: 'application/json', 'x-test-abort': '1' }
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'slow', arguments: {} } })
  const ctrl = new AbortController()
  const socketCall = reset ? request('http://' + host + '/mcp', { method: 'POST', agent: false, headers }) : undefined
  const pending = socketCall ? undefined :
    send('/mcp', { method: 'POST', headers, body, signal: ctrl.signal }).then(r => r.text()).catch(() => {})
  socketCall?.on('error', () => {}).end(body)
  try {
    for (let i = 0; i < 80 && !(await state()).waiting; i++) await wait(25)
    assert.equal((await state()).waiting, 1)
    if (socketCall) {
      assert.ok(socketCall.socket)
      socketCall.socket.resetAndDestroy()
    } else {
      ctrl.abort()
      await pending
    }
    for (let i = 0; i < 60 && (await state()).connectionsCancelled === before.connectionsCancelled; i++) await wait(25)
    const after = await state()
    if (after.requestAborts === before.requestAborts) return false
    assert.equal(after.connectionsCancelled, before.connectionsCancelled + 1)
    assert.equal(after.waiting, 0)
    return true
  } finally {
    socketCall?.destroy()
    ctrl.abort()
  }
}

async function exercise(runtime: string, version: string, send: Send, host?: string) {
  const passed = await edgeContract(send)
  if (host) {
    const tcpReset = await disconnectProbe(host, send, true)
    assert.ok(tcpReset, 'A TCP reset must propagate to the pending tool')
    const fetchAbort = await disconnectProbe(host, send, false)
    const disconnect = { tcpReset, fetchAbort }
    results.push({ runtime, version, passed, disconnect })
    console.log(runtime, 'peer disconnect propagated', disconnect)
  } else results.push({ runtime, version, passed })
  console.log(runtime, version, passed.length, 'checks passed')
}

async function localServer(runtime: string) {
  const executable = paths[runtime]
  assert.ok(executable, 'Unknown runtime ' + runtime)
  const reserve = createServer().listen(0, loopback)
  await once(reserve, 'listening')
  const address = reserve.address()
  assert.ok(address && typeof address !== 'string')
  const port = address.port
  await new Promise<void>(resolve => reserve.close(() => resolve()))
  const host = loopback + ':' + port
  const env = { PATH: process.env.PATH, HOME: cwd, DENO_NO_UPDATE_CHECK: '1', NO_COLOR: '1' }
  const version = execFileSync(executable, ['--version'], { encoding: 'utf8', env }).trim().split('\n')[0]!
  const args = runtime === 'workerd' ? ['serve', 'config.capnp']
    : runtime === 'deno' ? ['run', '--no-config', '--no-lock', '--cached-only', '--allow-net=' + host, 'deno.mjs']
      : ['run', 'bun.mjs']
  writeFileSync(join(cwd, 'config.capnp'), `
    using Workerd = import "/workerd/workerd.capnp";
    const config :Workerd.Config = (
      services = [(name = "mcp", worker = (
        compatibilityDate = "${compatibilityDate}", compatibilityFlags = ${JSON.stringify(compatibilityFlags)},
        modules = [(name = "worker.mjs", esModule = embed "worker.mjs")]
      ))],
      sockets = [(name = "http", address = "${host}", http = (), service = "mcp")]
    );
  `)
  const listen = `{ hostname: '${loopback}', port: ${port} }`
  writeFileSync(join(cwd, 'deno.mjs'), `import worker from './worker.mjs'; Deno.serve(${listen}, worker.fetch)`)
  writeFileSync(join(cwd, 'bun.mjs'), `import worker from './worker.mjs'; Bun.serve({... ${listen}, fetch: worker.fetch})`)
  const child = spawn(executable, args, { cwd, env, stdio: ['ignore', 'ignore', 'pipe'] })
  const closed = once(child, 'close')
  let logs = ''
  child.stderr.on('data', chunk => { logs = (logs + chunk).slice(-4096) })
  const send: Send = (path, init) => {
    const timeout = AbortSignal.timeout(10000)
    return fetch('http://' + host + path, {
      ...init, signal: init?.signal ? AbortSignal.any([timeout, init.signal]) : timeout,
    })
  }
  try {
    for (let i = 0; i < 100; i++) {
      if (child.exitCode !== null) throw new Error('Server exited before startup')
      const health = await send('/health').catch(() => null)
      if (health) {
        const data = await health.text()
        assert.ok(health.ok, data.slice(0, 256))
        return await exercise(runtime, version, send, host)
      }
      await wait(100)
    }
    throw new Error('Runtime startup timed out')
  } catch (cause) {
    throw new Error(runtime + ' failed. ' + logs, { cause })
  } finally {
    if (child.exitCode === null) child.kill()
    const force = setTimeout(() => child.kill('SIGKILL'), 2000)
    try { await closed } finally { clearTimeout(force) }
  }
}

try {
  const archive = values.archive ? resolve(values.archive) : join(cwd, JSON.parse(execFileSync(process.execPath,
    [npm, 'pack', '--json', '--pack-destination', cwd], { encoding: 'utf8' }))[0].filename)
  assert.ok(archive.endsWith('.tgz'))
  const sha512 = createHash('sha512').update(readFileSync(archive)).digest('hex')
  writeFileSync(join(cwd, 'package.json'), '{"private":true,"type":"module"}')
  execFileSync(process.execPath, [npm, 'install', '--ignore-scripts', '--prefer-offline', '--no-audit', '--no-fund',
    archive, 'zod@4'], { cwd })
  const { code, report } = await bundleEdge(cwd)
  const worker = join(cwd, 'worker.mjs')
  writeFileSync(worker, code)
  console.log('Installed worker fixture', report.bytes, 'bytes,', report.gzip, 'gzip. No Node compatibility flag.')
  for (const runtime of runtimes) {
    if (runtime === 'node') {
      const { default: mod } = await import(pathToFileURL(worker).href)
      await exercise(runtime, process.version, (path, init) => mod.fetch(new Request('http://localhost' + path, init)))
    } else if (runtime === 'vm') {
      const require = createRequire(import.meta.url)
      const pkg = process.env.EDGE_VM_MODULE || '@edge-runtime/vm'
      const { EdgeVM } = require(pkg)
      const { version } = require(pkg + '/package.json')
      const script = await transform(code, { format: 'iife', globalName: 'worker', target: 'es2022' })
      const vm = new EdgeVM({ initialCode: script.code +
        "\naddEventListener('fetch', event => event.respondWith(worker.default.fetch(event.request)))" })
      await exercise(runtime, version, (path, init) => vm.dispatchFetch('http://localhost' + path, init))
    } else await localServer(runtime)
  }
  if (values.report) writeFileSync(values.report, JSON.stringify({
    sha512, compatibilityDate, compatibilityFlags, ...report, results,
  }, null, 2) + '\n')
} finally {
  rmSync(cwd, { recursive: true, force: true })
}
