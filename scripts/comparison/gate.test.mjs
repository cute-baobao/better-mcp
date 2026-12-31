import test from 'node:test'
import assert from 'node:assert/strict'
import { inspect, gate } from './gate.mjs'
const cfg = {
  calls: 2400,
  rounds: 5,
  concurrency: 16,
  tools: 10,
  names: ['better', 'sdk2'],
  scenarios: ['plain', 'sdk'],
  node: 'v22.24.0',
  cpu: 'test',
  cores: 4,
  memory: 256,
  arch: 'arm64',
  platform: 'darwin',
  release: 'mock',
}
const data = cfg.scenarios.flatMap((scenario) =>
  cfg.names.flatMap((target) =>
    Array.from({ length: 5 }, (_, i) => ({
      target,
      scenario,
      round: i + 1,
      calls: 2400,
      errors: 0,
      concurrency: 16,
      tools: 10,
      warmup: 160,
      measured: 2400,
      executed: 2561 + Number(scenario === 'sdk'),
      rps: 10000,
      peakRss: 104857600,
      p50: 1,
      p95: 4,
      p99: 9,
      serverUs: 99,
      clientUs: 136,
    })),
  ),
)
const baseline = inspect(cfg, data)
test('exact thresholds pass and other frameworks never gate the release', () => {
  const cur = inspect(
    cfg,
    data.map((x) => ({ ...x, rps: x.target === 'better' ? 9000 : 40, p95: 4 * 1.15, peakRss: x.peakRss * 1.15 })),
  )
  assert.equal(gate(baseline, cur).status, 'pass')
})
test('a regression in any scenario requires a review', () => {
  const cur = inspect(
    cfg,
    data.map((x) => (x.scenario === 'sdk' ? { ...x, rps: 8999, p95: 4.61, peakRss: x.peakRss * 1.16 } : x)),
  )
  assert.deepEqual(
    gate(baseline, cur).warnings.map((w) => w.key),
    ['rps', 'p95', 'peakRss'],
  )
})
test('requires complete successful calls and every execution', () => {
  assert.throws(() => inspect(cfg, data.slice(1)))
  for (const mod of [
    { round: 2 },
    { measured: 2300 },
    { executed: 1 },
    { warmup: 50 },
    { errors: 1 },
    { peakRss: 0 },
    { rps: NaN },
    { p95: 0 },
  ]) {
    assert.throws(() => inspect(cfg, [{ ...data[0], ...mod }, ...data.slice(1)]))
  }
})
test('rejects incompatible environment and benchmark shape', () => {
  for (const changes of [
    { node: 'other' },
    { platform: 'other' },
    { cpu: 'other' },
    { calls: 12000 },
    { rounds: 3 },
    { names: ['sdk2', 'better'] },
    { tools: 20 },
  ]) {
    assert.throws(() => gate(baseline, { ...baseline, cfg: { ...cfg, ...changes } }))
  }
})
test('one noisy round cannot change the five-round median', () => {
  assert.equal(gate(baseline, inspect(cfg, [{ ...data[0], rps: 1 }, ...data.slice(1)])).status, 'pass')
})
