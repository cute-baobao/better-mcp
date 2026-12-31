import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { buildSync } from 'esbuild'

const { values } = parseArgs({ options: {
  calls: { type: 'string' }, baseline: { type: 'string' }, capacity: { type: 'boolean' }, json: { type: 'boolean' },
} })
const npm = process.env.npm_execpath
assert.ok(npm, 'Run npm run bench')
const run = (args: string[], cwd = process.cwd()) =>
  execFileSync(process.execPath, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })

function compare() {
  const args = ['scripts/bench-report.ts']
  if (values.calls !== undefined) args.push('--calls', values.calls)
  const tag = values.baseline
  if (!tag) return JSON.parse(run(args))
  assert.match(tag, /^v\d+\.\d+\.\d+$/, 'Use a local stable tag, e.g. --baseline v0.0.4')
  const ref = 'refs/tags/' + tag
  execFileSync('git', ['merge-base', '--is-ancestor', ref, 'HEAD'])
  const dir = mkdtempSync(join(tmpdir(), 'better-mcp-baseline-'))
  try {
    execFileSync('git', ['-c', 'advice.detachedHead=false', 'clone', '--quiet', '--local', '--no-hardlinks',
      '--single-branch', '--branch', tag, '.', dir])
    const sha = (args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim()
    assert.equal(sha(['-C', dir, 'rev-parse', 'HEAD']), sha(['rev-parse', ref + '^{commit}']))
    run([npm!, 'ci', '--prefer-offline', '--no-audit', '--no-fund'], dir)
    return JSON.parse(run([...args, '--baseline', dir]))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const http = compare()
const entry = 'dist/bench/http.js'
buildSync({ entryPoints: ['scripts/bench-http.ts'], outfile: entry, format: 'esm', platform: 'node', target: 'node22' })
const internal = ['call', 'sdk', 'fetch', 'json', 'parsed', 'modern'].map(mode => {
  const large = ['json', 'parsed', 'modern'].includes(mode)
  return JSON.parse(run(['--expose-gc', entry, mode, '--json', '--tools', '10',
    '--calls', large ? '2000' : '3000', '--bytes', large ? '16384' : '0']))
})
const capacity = values.capacity
  ? run(['scripts/bench-container.ts', '.', '900']).trim().split('\n').map(line => JSON.parse(line))
  : null
if (capacity) assert.equal(capacity.at(-1)?.killed, 'false')
const budget = !values.baseline ? 'uncompared' : http.warnings.length ? 'review' : 'pass'
const result = {
  budget, command: process.argv.slice(2), internal, capacity,
  limits: { minThroughputRatio: 0.9, maxP95Ratio: 1.15, maxPeakRssRatio: 1.15 },
  http: { ...http, command: ['npm', 'run', '--silent', 'bench', '--', ...process.argv.slice(2)] },
}
if (values.json) {
  console.log(JSON.stringify(result, null, 2))
} else {
  for (const target of http.reports) {
    console.log(target.version, target.sha)
    console.table(Object.entries<{ median: Record<string, number> }>(target.scenarios).map(([mode, s]) =>
      ({ mode, ...s.median })))
  }
  console.table(internal)
  console.log('Throughput in requests/s, latency in ms, memory in bytes.')
  console.log('HTTP budget:', budget, ...http.warnings)
  console.log('128 MiB container:', capacity?.at(-2) ?? 'not run (add --capacity)')
}
if (budget === 'review') process.exitCode = 1
