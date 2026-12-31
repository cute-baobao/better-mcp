import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { queue } from './standards.mjs'
import { drill, cold, first, steps, isCancellation } from './standards-data.mjs'

function repeat(count, sample, start = 1) {
  return queue.flatMap((target) =>
    Array.from({ length: count }, (_, i) => ({ target, round: i + start, ...sample(i + start) })),
  )
}

function mixed(hold) {
  const base = JSON.parse(readFileSync(new URL('./drill-config.json', import.meta.url)))
  if (hold) {
    const ramp = base.stages.at(-1)
    ramp.duration_ms = 12500
    base.stages.push({ ...ramp, stage: 'soak', duration_ms: 2500 })
  }
  const cfg = { base, roster: queue, rounds: 3, commit: '284244af63efb109959ccf3cecea0000bad3bfe3' }
  const rows = repeat(3, () => ({
    node: 'v24.15.0',
    arch: 'arm64',
    run: { state: 'completed' },
    assignments: [
      { stage: 'preflight', from: 0, to: 1, ms: 3000 },
      { stage: 'baseline', from: 0, to: 5, ms: 5000 },
      { stage: 'ramp', from: 0, to: 5, ms: hold ? 12500 : 15000 },
      { stage: 'ramp', from: 5, to: 32, ms: 5999 },
      { stage: 'ramp', from: 32, to: 41, ms: 2999 },
      ...(hold ? [{ stage: 'soak', from: 0, to: 50, ms: 2500 }] : []),
    ],
    stability: { protocol_error_rate: 0, stability_score: 100 },
    metrics: {
      total_ops: 23000,
      failed_ops: 46,
      duration_ms: 23000,
      throughput: 1000,
      latency_p95_ms: 3,
      latency_p99_ms: 4,
      by_tool: { benchmark_echo: { total_ops: 20700, success_ops: 20660, failure_ops: 40 } },
    },
    share: 0.9,
    cancelled: 46,
    otherErrors: 0,
    server: { executed: 20661 },
    errors: { signatures: [{ pattern: 'operation cancelled', sample_error: 'operation cancelled', count: 46 }] },
  }))
  for (const row of rows) {
    for (const section of [row.run, row.metrics, row.stability, row.errors])
      section.run_id = 'run_' + row.target + '_' + row.round
  }
  return { cfg, rows }
}

test('mixed load uses actual allocation and subtracts cancellations from throughput', () => {
  const { cfg, rows } = mixed(false)
  const result = drill('drill', cfg, rows)
  assert.equal(result.stats.max, '41')
  assert.equal(result.rows[0][1], 998)
  assert.equal(result.rows[0][6], 138)
  assert.throws(() =>
    drill(
      'drill',
      cfg,
      rows.filter((r) => r.round === 1),
    ),
  )
  assert.throws(() =>
    drill(
      'drill',
      cfg,
      rows.map((r) => (r.target === 'use' ? { ...r, target: 'extra' } : r)),
    ),
  )
  assert.ok(
    isCancellation({ pattern: 'HTTP <NUM>: operation cancelled', sample_error: 'HTTP 200: operation cancelled' }),
  )
  assert.ok(
    !isCancellation({ pattern: 'HTTP <NUM>: operation cancelled', sample_error: 'HTTP 503: operation cancelled' }),
  )
})

test('Drill rejects copied rounds, mismatched sources and a missing or truncated ramp', () => {
  const { cfg, rows } = mixed(false)
  const copies = structuredClone(rows)
  copies[1] = { ...copies[0], round: 2 }
  assert.throws(() => drill('drill', cfg, copies), /Duplicate run ID/)
  for (const alter of [
    (r) => {
      r.metrics.run_id = 'unrelated'
    },
    (r) => {
      r.assignments = r.assignments.slice(0, 2)
    },
    (r) => {
      r.assignments = r.assignments.slice(0, 3)
    },
    (r) => {
      r.assignments[3].from = 6
    },
    (r) => {
      r.assignments.push({ stage: 'soak', from: 0, to: 50, ms: 2500 })
    },
  ]) {
    const bad = structuredClone(rows)
    alter(bad[0])
    assert.throws(() => drill('drill', cfg, bad))
  }
})

test('rejects partial allocation, misclassified errors, incorrect shares and execution counts', () => {
  const { cfg, rows } = mixed(true)
  assert.equal(drill('drill50', cfg, rows).stats.max, '50')
  for (const alter of [
    (r) => r.assignments.pop(),
    (r) => {
      r.assignments.at(-1).from = 49
    },
    (r) => {
      r.assignments.at(-1).ms = 0
    },
    (r) => {
      r.assignments[0].to = 2
    },
    (r) => {
      r.share = 0.91
    },
    (r) => {
      r.server.executed = 20659
    },
    (r) => {
      r.errors.signatures[0].pattern = 'connection refused'
    },
    (r) => {
      r.errors.signatures.push({ pattern: 'connection refused', count: 1 })
    },
    (r) => {
      r.metrics.operations_truncated = true
    },
    (r) => {
      r.metrics.failed_ops++
    },
    (r) => {
      Object.assign(r.metrics.by_tool.benchmark_echo, { failure_ops: 47, success_ops: 20653 })
    },
    (r) => {
      r.stability.protocol_error_rate = 0.0001
    },
  ]) {
    const bad = structuredClone(rows)
    alter(bad[0])
    assert.throws(() => drill('drill50', cfg, bad))
  }
})

test('first-chunk and complete-body latencies must describe the same valid measurement windows', () => {
  const window = (duration) => ({
    count: 10,
    duration,
    first: { p50: 0.8, p95: 1, p99: 2 },
    body: { p50: 0.9, p95: 1.1, p99: 2.2 },
  })
  const rows = [1, 30].flatMap((tools) =>
    repeat(5, () => ({
      node: 'v22.24.0',
      tools,
      executed: 30,
      warmup: window(50),
      sample: window(300),
      steady: window(1250),
    })),
  )
  assert.deepEqual(first(rows).levels[30].rows[0], ['better', 0.8, 1, 0.8, 1, 50])
  for (const alter of [
    (r) => {
      r.node = 'v24.15.0'
    },
    (r) => {
      r.executed--
    },
    (r) => {
      r.warmup.count = 4
      r.executed = 24
    },
    (r) => {
      r.steady.duration = 1249
    },
    (r) => {
      r.sample.first.p95 = NaN
    },
    (r) => {
      r.sample.first.p50 = 0
    },
    (r) => {
      r.sample.first.p99 = 0.5
    },
    (r) => {
      r.steady.body.p95 = 0.95
    },
  ]) {
    const bad = structuredClone(rows)
    alter(bad[0])
    assert.throws(() => first(bad))
  }
})

test('TCP launch quantiles exclude exactly ten warm-ups per target', () => {
  const rows = repeat(
    110,
    (round) => ({
      node: 'v24.15.0',
      os: 'darwin',
      arch: 'arm64',
      ms: round <= 0 ? 5000 : round,
      warmup: round <= 0,
    }),
    -9,
  )
  assert.equal(cold(rows).rows[0][1], 50.5)
  assert.throws(() => cold(rows.slice(1)))
  rows[0].warmup = false
  assert.throws(() => cold(rows))
})

test('Inspector counts exclude the single preflight tool execution and keep client warnings', () => {
  const ok = { ok: 300, requests: 300, durationMs: 30000, errorRate: 0, toolErrors: 0, errors: 0 }
  const stages = [10, 25, 50, 100].map((level) => ({
    ...ok,
    level,
    stepBy: 'concurrency',
    concurrency: level,
    elapsedMs: 30005,
    okThroughput: 10,
    latencyMs: { p50: 1, p95: 2, p99: 3 },
  }))
  const rows = repeat(1, () => ({
    node: 'v22.24.0',
    version: '2.21.0',
    measured: 1200,
    executed: 1201,
    warnings: 7,
    suppress: false,
    client: { cpuUs: 1000, peakRss: 50000000 },
    data: { result: { ...ok, ok: 1200, requests: 1200, stages } },
  }))
  assert.equal(steps(rows).levels[100].rows[0][5], 300)
  assert.throws(() => steps(rows.slice(1)))
  assert.throws(() => steps([{ ...rows[0], executed: 1200 }, ...rows.slice(1)]))
  assert.throws(() => steps([{ ...rows[0], suppress: true }, ...rows.slice(1)]))
  for (const changes of [
    { toolErrors: 1 },
    { concurrency: 10 },
    { stepBy: 'rps' },
    { elapsedMs: 15000, okThroughput: 20 },
    { okThroughput: 12 },
  ]) {
    const bad = structuredClone(rows)
    Object.assign(bad[0].data.result.stages[1], changes)
    assert.throws(() => steps(bad))
  }
})
