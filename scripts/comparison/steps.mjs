import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { mkdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { withServer, check, pick, file, started, seq } from './standards.mjs'
const [label = 'steps', list = 'default', seconds = '30', levels = '10,25,50,100', repeats = '1'] =
  process.argv.slice(2)
const cli = fileURLToPath(
  new URL(
    './inspector/node_modules/@modelcontextprotocol/inspector/clients/launcher/build/index.js',
    import.meta.url,
  ),
)
const version = JSON.parse(
  readFileSync(new URL('./inspector/node_modules/@modelcontextprotocol/inspector/package.json', import.meta.url)),
).version
const save = file(label)
const root = resolve('inspector', '.isolated-home')
mkdirSync(root, { mode: 0o700, recursive: true })
const roster = pick(list)
process.env.INSPECT_WIRE = '1'
const timeout = Number(seconds) * levels.split(',').length * 1000 + 55000
for (let i = 0; i < +repeats; i++)
  for (const [index, target] of seq(roster, i * 2).entries())
    await withServer(
      target,
      'echo',
      1,
      async ({ url, stats }) => {
        const preflight = await check(url)
        const args = [
          '--cli',
          url,
          '--method',
          'tools/call',
          '--tool-name',
          'benchmark_echo',
          '--tool-arg',
          'message=hello',
          '--load',
          '--load-steps',
          levels,
          '--load-step-duration',
          seconds,
          '--load-max-error-rate',
          '0',
          '--format',
          'json',
        ]
        const mark = started()
        const suppress = process.env.INSPECT_QUIET === '1'
        const flags = [
          '--import=./inspector-usage.mjs',
          ...(suppress ? ['--disable-warning=MaxListenersExceededWarning'] : []),
        ]
        const child = spawn(process.execPath, [cli, ...args], {
          timeout,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: {
            NODE_OPTIONS: flags.join(' '),
            HOME: root,
            PATH: process.env.PATH,
            XDG_CONFIG_HOME: root,
            DO_NOT_TRACK: '1',
            NO_COLOR: '1',
            TZ: 'UTC',
            NODE_ENV: 'production',
          },
        })
        let stdout = '',
          stderr = '',
          warnings = 0
        const usage = []
        child.stdout.on('data', (value) => {
          stdout += value.toString()
        })
        const lines = createInterface({ input: child.stderr })
        lines.on('line', (line) => {
          if (line.startsWith('INSPECTOR_USAGE ')) usage.push(JSON.parse(line.slice(16)))
          else if (line.includes('MaxListenersExceededWarning')) warnings++
          else if (stderr.length < 1300) stderr += line + '\n'
        })
        const [code] = await once(child, 'close')
        if (code !== 0) console.error(stderr, stdout.slice(-1100))
        assert.equal(code, 0)
        const { executed, wire } = await stats()
        const measured = executed - 1
        const data = JSON.parse(stdout)
        const result = data.result ?? data
        assert.equal(measured, result.ok)
        assert.equal(result.errorRate, 0)
        assert.equal(result.toolErrors, 0)
        assert.equal(result.errors, 0)
        assert.deepEqual(
          result.stages.map((x) => x.level),
          levels.split(',').map(Number),
        )
        assert.ok(
          result.stages.every((r) => r.ok === r.requests && r.ok > 0 && r.durationMs === Number(seconds) * 1000),
        )
        const client = usage.sort((a, b) => b.cpuUs - a.cpuUs)[0]
        assert.ok(client?.cpuUs > 0)
        save({
          ...mark,
          executed,
          warnings,
          suppress,
          usage,
          client,
          wire: wire.slice(2),
          round: i + 1,
          index,
          target,
          version,
          preflight,
          args: args.map((s) => (s === url ? '<local-url>' : s)),
          measured,
          data,
        })
        console.log(
          mark.at,
          target,
          measured,
          'warnings',
          warnings,
          'RSS',
          Math.round(client.peakRss / 2 ** 20),
          'MiB',
          result.stages.map((s) => [s.level, s.okThroughput, s.latencyMs.p95]),
        )
        if (stderr) console.error(stderr.slice(0, process.env.INSPECT_TRACE ? 1550 : 330))
        assert.ok(measured > 0)
      },
      timeout + 15000,
    )
