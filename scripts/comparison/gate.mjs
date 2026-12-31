import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { quantile } from './aggregate.mjs'
export const limits = { rps: 0.9, p95: 1.15, peakRss: 1.15 }
export function inspect(cfg, data) {
  const { calls, rounds, concurrency, tools, names, scenarios } = cfg
  for (const n of [calls, rounds, concurrency, tools]) assert.ok(Number.isInteger(n) && n > 0)
  assert.equal(calls % concurrency, 0)
  assert.ok(names.length && scenarios.length)
  assert.equal(new Set(names).size, names.length)
  assert.equal(new Set(scenarios).size, scenarios.length)
  assert.equal(data.length, names.length * scenarios.length * rounds, 'missing or extra samples')
  const result = {}
  for (const scenario of scenarios) {
    result[scenario] = {}
    for (const target of names) {
      const group = data.filter((r) => r.scenario === scenario && r.target === target)
      assert.deepEqual(
        group.map((r) => r.round).sort((a, b) => a - b),
        Array.from({ length: rounds }, (_, i) => i + 1),
        target + ' ' + scenario + ' invalid round coverage',
      )
      for (const r of group) {
        assert.equal(r.calls, calls)
        assert.equal(r.concurrency, concurrency)
        assert.equal(r.tools, tools)
        assert.equal(r.errors, 0)
        assert.equal(r.measured, calls)
        assert.equal(r.warmup, Math.max(160, Math.ceil(calls / 15 / concurrency) * concurrency))
        assert.equal(r.executed, calls + r.warmup + 1 + Number(scenario === 'sdk'))
        for (const key of ['p50', 'p95', 'p99', 'rps', 'peakRss', 'serverUs', 'clientUs'])
          assert.ok(Number.isFinite(r[key]) && r[key] > 0, key)
        assert.ok(r.p50 <= r.p95 && r.p95 <= r.p99)
      }
      result[scenario][target] = Object.fromEntries(
        ['p50', 'p95', 'p99', 'rps', 'peakRss', 'serverUs', 'clientUs'].map((key) => [
          key,
          quantile(group.map((r) => r[key])),
        ]),
      )
    }
  }
  return { cfg, result }
}
export function gate(base, next) {
  for (const k of [
    'platform',
    'arch',
    'release',
    'cpu',
    'cores',
    'memory',
    'node',
    'calls',
    'rounds',
    'tools',
    'concurrency',
    'scenarios',
    'names',
  ]) {
    assert.ok(base.cfg[k] != null && next.cfg[k] != null, 'missing ' + k)
    assert.deepEqual(base.cfg[k], next.cfg[k], 'not comparable: ' + k)
  }
  assert.ok(base.cfg.rounds >= 5, 'Budget review needs at least five complete rounds')
  assert.ok(base.cfg.names.includes('better'))
  const warnings = []
  const ratios = {}
  for (const scenario of base.cfg.scenarios) {
    const a = base.result[scenario].better,
      b = next.result[scenario].better
    const ratiosForScenario = (ratios[scenario] = {})
    for (const [key, bound] of Object.entries(limits)) {
      ratiosForScenario[key] = b[key] / a[key]
      const review = key === 'rps' ? b[key] < a[key] * bound : b[key] > a[key] * bound
      if (review) warnings.push({ scenario, key, base: a[key], value: b[key], change: b[key] / a[key] - 1 })
    }
  }
  return { status: warnings.length ? 'review' : 'pass', ratios, warnings }
}
export function load(stem) {
  const cfg = JSON.parse(readFileSync(stem + '.config.json'))
  const data = readFileSync(stem + '.jsonl', 'utf8')
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s))
  return inspect(cfg, data)
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const [candidate, baseline] = process.argv.slice(2)
  assert.ok(candidate, 'usage: node gate.mjs path/to/run [path/to/baseline]  (without suffix)')
  const current = load(candidate)
  const out = baseline ? gate(load(baseline), current) : { status: 'uncompared', medians: current.result }
  console.log(JSON.stringify(out, null, 2))
  if (out.status === 'review') process.exitCode = 1
}
