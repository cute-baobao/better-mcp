import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { quantile } from './aggregate.mjs'
import { limits } from './gate.mjs'

export const revisions = {
  '0.0.4': '091f0c579cfb86d9780fa77c99275c9ea0fbe712',
  '0.0.9': 'f5f5389b99c281d702adb84e6e03a59d0e2ef240',
  '0.1.0': 'b0a3eaefef1db7edcf422accb4ff902d7675dd43',
}

export function checkPair(document, version) {
  const { http, budget, internal } = document
  assert.deepEqual(document.command, ['--baseline', 'v' + version, '--calls', '12000', '--json'])
  assert.deepEqual(document.limits, {
    minThroughputRatio: limits.rps,
    maxP95Ratio: limits.p95,
    maxPeakRssRatio: limits.peakRss,
  })
  assert.deepEqual(http.command, ['npm', 'run', '--silent', 'bench', '--', ...document.command])
  assert.deepEqual([http.rounds, http.calls, http.warmup, http.concurrency], [5, 12000, 800, 16])
  assert.equal(http.node, 'v22.24.0')
  assert.equal(http.platform, 'darwin')
  assert.equal(http.arch, 'arm64')
  assert.deepEqual(
    http.reports.map((r) => r.version),
    [version, '0.1.0'],
  )
  const warnings = []
  const [before, after] = http.reports
  for (const report of http.reports) {
    assert.equal(report.sha, revisions[report.version])
    assert.deepEqual(Object.keys(report.scenarios).sort(), ['auth', 'plain', 'sdk'])
    for (const [name, scenario] of Object.entries(report.scenarios)) {
      assert.equal(scenario.data.length, http.rounds)
      for (const r of scenario.data) {
        assert.equal(r.errors, 0)
        assert.ok(r.p50 > 0 && r.p50 <= r.p95 && r.p95 <= r.p99)
        for (const key of ['rps', 'peakRss', 'heapAfterGc', 'initMs', 'firstMs', 'p50', 'p95', 'p99'])
          assert.ok(Number.isFinite(r[key]) && r[key] > 0)
        if (name === 'sdk') assert.ok(Number.isFinite(r.firstSdkMs) && r.firstSdkMs > 0)
        else assert.equal(r.firstSdkMs, null)
      }
      for (const key of [
        'rps',
        'peakRss',
        'p50',
        'p95',
        'p99',
        'heapAfterGc',
        'initMs',
        'firstMs',
        'firstSdkMs',
        'errors',
      ]) {
        const values = scenario.data.map((r) => r[key]).filter((v) => v !== null)
        assert.equal(scenario.median[key], values.length ? quantile(values) : null, key)
      }
    }
  }
  for (const name of ['plain', 'auth', 'sdk']) {
    const a = before.scenarios[name].median,
      b = after.scenarios[name].median
    if (b.rps < a.rps * limits.rps) warnings.push(name + ': throughput')
    for (const key of ['p95', 'peakRss']) if (b[key] > a[key] * limits[key]) warnings.push(name + ': ' + key)
  }
  assert.deepEqual(http.warnings, warnings)
  assert.equal(budget, warnings.length ? 'review' : 'pass')
  assert.deepEqual(
    internal.map((x) => x.mode),
    ['call', 'sdk', 'fetch', 'json', 'parsed', 'modern'],
  )
  internal.forEach((entry, i) => {
    assert.equal(entry.count, i < 3 ? 3000 : 2000)
    assert.equal(entry.tools, 10)
    assert.equal(entry.bytes, i < 3 ? 0 : 16384)
    assert.ok(
      Number.isFinite(entry.rps) && entry.rps > 0 && Number.isSafeInteger(entry.peakRss) && entry.peakRss > 0,
    )
  })
  return { budget, warnings, internal, command: document.command, reports: http.reports }
}

export function versions(dir) {
  const files = readdirSync(dir)
  const read = (file) => readFileSync(join(dir, file), 'utf8')
  const host = JSON.parse(read('host.json'))
  assert.equal(host.node, 'v22.24.0')
  assert.equal(host.arch, 'arm64')
  const comparisons = {}
  for (const version of ['0.0.4', '0.0.9']) {
    const names = files.filter((n) => n.startsWith('v' + version + '-') && n.endsWith('.json')).sort()
    const attempts = names.map((file) => checkPair(JSON.parse(read(file)), version))
    assert.deepEqual(
      names,
      attempts[0]?.budget === 'review'
        ? ['v' + version + '-1.json', 'v' + version + '-2.json']
        : ['v' + version + '-1.json'],
    )
    assert.equal(attempts.at(-1).budget, 'pass', 'Unresolved performance review for ' + version)
    comparisons[version] = attempts
  }
  const bundles = {}
  for (const version of Object.keys(revisions)) {
    const match = read('v' + version + '.txt')
      .trim()
      .match(
        /^Starter loads (\d+) bytes \((\d+) gzip\) initially, (\d+) bytes \((\d+) gzip\) with all transports\.$/,
      )
    assert.ok(match)
    const [initial, initialGzip, all, allGzip] = match.slice(1).map(Number)
    assert.ok(initial > initialGzip && initialGzip > 0 && all > initial && allGzip > initialGzip)
    bundles[version] = { initial, initialGzip, all, allGzip }
  }
  return { host, comparisons, bundles }
}
