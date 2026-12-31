import assert from 'node:assert/strict'
import test from 'node:test'
import { verifyCapacity } from './capacity.mjs'
import { summarize } from './collect.mjs'
import { checkPair, revisions } from './versions.mjs'

const MiB = 2 ** 20

function rejectChanges(validate, sample, changes) {
  for (const change of changes) {
    const input = structuredClone(sample)
    change(input)
    assert.throws(() => validate(input), assert.AssertionError, String(change))
  }
}

function pair(baseline, review = false) {
  const command = ['--baseline', 'v' + baseline, '--calls', '12000', '--json']
  function report(version) {
    function scenario(sdk) {
      const slow = sdk && review && version === '0.1.0'
      const median = {
        rps: slow ? 8999 : 10000,
        p50: 1,
        p95: slow ? 5 : 4,
        p99: 8,
        errors: 0,
        initMs: 60,
        firstMs: 20,
        firstSdkMs: sdk ? 50 : null,
        peakRss: (slow ? 116 : 100) * MiB,
        heapAfterGc: 25 * MiB,
      }
      const data = [5, -7, 0, -1, 2].map((delta) => ({ ...median, rps: median.rps + delta }))
      return { data, median }
    }
    return {
      version,
      sha: revisions[version],
      scenarios: { plain: scenario(false), auth: scenario(false), sdk: scenario(true) },
    }
  }
  return {
    budget: review ? 'review' : 'pass',
    command,
    capacity: null,
    limits: { minThroughputRatio: 0.9, maxP95Ratio: 1.15, maxPeakRssRatio: 1.15 },
    http: {
      node: 'v22.24.0',
      platform: 'darwin',
      arch: 'arm64',
      rounds: 5,
      calls: 12000,
      warmup: 800,
      concurrency: 16,
      command: ['npm', 'run', '--silent', 'bench', '--', ...command],
      reports: [report(baseline), report('0.1.0')],
      warnings: review ? ['sdk: throughput', 'sdk: p95', 'sdk: peakRss'] : [],
    },
    internal: ['call', 'sdk', 'fetch', 'json', 'parsed', 'modern'].map((mode, i) => ({
      mode,
      count: i < 3 ? 3000 : 2000,
      tools: 10,
      bytes: i < 3 ? 0 : 16384,
      rps: 5000,
      rss: 70 * MiB,
      peakRss: 75 * MiB,
      heapUsed: 10 * MiB,
    })),
  }
}

test('paired releases recalculate the budget for both baselines and preserve a review', () => {
  for (const version of ['0.0.4', '0.0.9']) {
    assert.equal(checkPair(pair(version), version).budget, 'pass')
    const flagged = pair(version, true)
    assert.deepEqual(checkPair(flagged, version).warnings, flagged.http.warnings)
    flagged.budget = 'pass'
    flagged.http.warnings = []
    assert.throws(() => checkPair(flagged, version))
  }
})

test('rejects a mismatched, incomplete or edited paired benchmark', () => {
  rejectChanges((d) => checkPair(d, '0.0.9'), pair('0.0.9'), [
    (d) => {
      d.http.reports[1].sha = revisions['0.0.4']
    },
    (d) => {
      d.http.command[6] = 'v0.0.4'
    },
    (d) => {
      d.http.warmup = 160
    },
    (d) => {
      d.limits.minThroughputRatio = 0.5
    },
    (d) => {
      d.internal[4].bytes = 0
    },
    (d) => d.http.reports[0].scenarios.auth.data.pop(),
    (d) => {
      d.http.reports[0].scenarios.sdk.data[0].firstSdkMs = null
    },
    (d) => {
      d.http.reports[1].scenarios.plain.data[2].errors = 1
    },
    (d) => {
      d.http.reports[1].scenarios.auth.median.rps++
    },
    (d) => {
      d.http.reports[1].scenarios.auth.data[2].p99 = Infinity
    },
  ])
})

function capacity() {
  const stats = (minute) => ({
    node: 'v22.24.0',
    max: String(128 * MiB),
    peak: String((60 + minute) * MiB),
    events: 'low 0\nhigh 0\nmax 0\noom 0\noom_kill 0\noom_group_kill 0',
  })
  const completed = 900_015
  return [
    { seconds: 900, image: 'sha256:' + 'a'.repeat(64), initial: stats(0) },
    ...Array.from({ length: 15 }, (_, i) => ({
      elapsed: 60 * (i + 1),
      completed: 60_000 * (i + 1),
      ...stats(i + 1),
    })),
    { completed, errors: 0, ...stats(15) },
    { completed, killed: 'false' },
  ]
}

test('capacity retains the final in-flight completions separately from the minute samples', () => {
  const result = verifyCapacity(capacity())
  assert.equal(result.samples.length, 15)
  assert.deepEqual(result.samples.at(-1), [900, 900_000, 75 * MiB])
  assert.equal(result.completed, 900_015)
  assert.equal(result.peak, 75 * MiB)
  const delayed = capacity()
  delayed.at(-3).elapsed = 901
  assert.equal(verifyCapacity(delayed).samples.at(-1)[0], 901)
})

test('rejects truncated capacity logs, counters moving backwards, errors and memory events', () => {
  rejectChanges(verifyCapacity, capacity(), [
    (rows) => rows.splice(5, 1),
    (rows) => {
      rows[6].elapsed = 230
    },
    (rows) => {
      rows.at(-3).elapsed = 899
    },
    (rows) => {
      rows[4].completed = 1
    },
    (rows) => {
      rows[4].peak = String(50 * MiB)
    },
    (rows) => {
      rows[4].peak = 'Infinity'
    },
    (rows) => {
      rows[4].events = 'oom 1\noom_kill 0'
    },
    (rows) => {
      rows[0].initial.max = String(256 * MiB)
    },
    (rows) => {
      rows.at(-2).errors++
    },
    (rows) => {
      rows.at(-1).completed--
    },
    (rows) => {
      rows.at(-1).killed = 'true'
    },
  ])
})

test('metric summaries retain round order and compute robust medians and quartiles', () => {
  const rows = [1000, 400, 100, 300, 200].map((rps) => ({
    rps,
    p50: 1,
    p95: 4,
    p99: 8,
    peakRss: 100 * MiB,
    heapAfterGc: 25 * MiB,
    serverUs: 100,
    clientUs: 200,
    utilization: 0.5,
  }))
  const result = summarize(rows)
  assert.equal(result.rps, 300)
  assert.deepEqual(result.iqr, [200, 400])
  assert.deepEqual(
    result.rounds.map((row) => row[0]),
    [1000, 400, 100, 300, 200],
  )
  assert.throws(() => summarize([]))
  for (const change of [{ utilization: 1.1 }, { serverUs: NaN }, { p95: 9 }, { rps: 0 }]) {
    assert.throws(
      () => summarize([{ ...rows[0], ...change }, ...rows.slice(1)]),
      assert.AssertionError,
      Object.keys(change)[0],
    )
  }
})
