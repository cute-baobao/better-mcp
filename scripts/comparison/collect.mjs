// Collect the four independent workloads. Only comparisons within a run share a host.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inspect } from './gate.mjs'
import { versions, revisions } from './versions.mjs'
import { quantile } from './aggregate.mjs'
import { drill, cold, steps, first } from './standards-data.mjs'
import { verifyCapacity } from './capacity.mjs'
import { queue } from './standards.mjs'
import { peers } from './common.mjs'

const release = revisions['0.1.0']
const baseline = revisions['0.0.4']
const digest = '52b4b6e6121783de8b697ebb39a69a0f4d2a383ffef789c374fb372168136699'
const targets = [...peers, 'lovable', 'tanstack', 'tmcp', 'prefect']
const modern = targets.filter((t) => !['sdk1', 'hono', 'fast'].includes(t))
const scale = ['better', 'sdk2', 'sdk2-low', 'lovable', 'tanstack', 'use', 'tmcp']
const read = (file) => readFileSync(file, 'utf8')
const json = (file) => JSON.parse(read(file))
const lines = (file) =>
  read(file)
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line))
const pick = (object, keys) => Object.fromEntries(keys.map((k) => [k, object[k]]))
const median = (rows, key) => quantile(rows.map((r) => r[key]))
const metrics = ['rps', 'p50', 'p95', 'p99', 'peakRss', 'heapAfterGc', 'serverUs', 'clientUs', 'utilization']

export function locate(root, name) {
  const dir = join(root, 'comparison-' + name)
  const fixtures = readdirSync(dir, { recursive: true }).filter((f) => f.split('/').at(-1) === 'fixture.json')
  assert.equal(fixtures.length, 1, 'Expected one fixture in ' + dir)
  const path = resolve(dir, fixtures[0], '..')
  const host = json(join(path, 'fixture.json'))
  assert.equal(host.name, '@redbao/better-mcp')
  assert.equal(host.version, '0.1.0')
  assert.equal(host.sha256, digest)
  assert.equal(host.source, release)
  assert.equal(host.node, 'v22.24.0')
  assert.equal(host.arch, 'arm64')
  assert.equal(host.platform, name === 'drill' ? 'linux' : 'darwin')
  return { host, rows: (id) => lines(join(path, id + '.jsonl')), file: (id) => json(join(path, id + '.json')) }
}

export function summarize(rows) {
  assert.ok(rows.length)
  for (const r of rows) {
    for (const k of metrics) assert.ok(Number.isFinite(r[k]) && r[k] > 0, k)
    assert.ok(r.utilization <= 1)
    assert.ok(r.p50 <= r.p95 && r.p95 <= r.p99)
  }
  return {
    ...Object.fromEntries(metrics.map((k) => [k, median(rows, k)])),
    iqr: [
      quantile(
        rows.map((r) => r.rps),
        0.25,
      ),
      quantile(
        rows.map((r) => r.rps),
        0.75,
      ),
    ],
    rounds: rows.map((r) => metrics.map((k) => r[k])),
  }
}

function series(data, id, scenarios, names, calls = 12000, tools = 10) {
  const cfg = data.file(id + '.config')
  assert.equal(cfg.file, id)
  for (const key of ['node', 'platform', 'arch', 'cpu', 'memory', 'cores', 'release'])
    assert.equal(cfg[key], data.host[key], key)
  assert.deepEqual(cfg.names, names)
  assert.deepEqual(cfg.scenarios, scenarios)
  assert.equal(cfg.rounds, 5)
  assert.equal(cfg.tools, tools)
  assert.equal(cfg.calls, calls)
  assert.equal(cfg.concurrency, 16)
  const rows = data.rows(id)
  inspect(cfg, rows)
  return Object.fromEntries(
    scenarios.map((scenario) => {
      const samples = rows.filter((r) => r.scenario === scenario)
      const byTarget = Object.fromEntries(
        names.map((target) => [
          target,
          summarize(samples.filter((r) => r.target === target).sort((a, b) => a.round - b.round)),
        ]),
      )
      return [
        scenario,
        { calls, tools, rounds: cfg.rounds, concurrency: cfg.concurrency, warmup: samples[0].warmup, byTarget },
      ]
    }),
  )
}

function split(data) {
  assert.deepEqual(data.file('split.config'), {
    node: data.host.node,
    targets: ['better', 'sdk2'],
    rounds: 5,
    workers: [1, 2],
    concurrency: 16,
    calls: 12000,
    warmup: 800,
  })
  const rows = data.rows('split')
  assert.equal(rows.length, 20)
  const byTarget = {}
  for (const workers of [1, 2]) {
    const set = rows.filter((r) => r.workers === workers)
    inspect(
      { calls: 12000, rounds: 5, concurrency: 16, tools: 10, names: ['better', 'sdk2'], scenarios: ['plain'] },
      set.map((r) => ({ ...r, tools: 10 })),
    )
    for (const target of ['better', 'sdk2'])
      byTarget[target + '-' + workers] = summarize(set.filter((r) => r.target === target))
  }
  return { calls: 12000, tools: 10, rounds: 5, concurrency: 16, warmup: 800, byTarget }
}

export function field(data) {
  const groups = {
    ...series(data, 'field', ['plain', 'auth', 'sdk'], targets),
    ...series(data, 'modernField', ['modern'], modern),
    ...series(data, 'typedField', ['typed'], targets),
    ...series(data, 'waitField', ['delay'], targets, 2400),
    ...series(data, 'sizeField', ['large'], targets, 4800),
  }
  const probes = data.rows('probes')
  let samples = 0,
    measured = 0
  for (const [scenario, g] of Object.entries(groups)) {
    for (const target of Object.keys(g.byTarget)) {
      const matches = probes.filter((r) => r.target === target && r.scenario === scenario)
      assert.equal(matches.length, 1)
      const p = matches[0]
      assert.ok(p.ok && p.executed === 2 && p.listed === 10 && p.tools === 10 && p.exit === 0)
      assert.ok(Number.isSafeInteger(p.frameBytes) && p.frameBytes > 0)
      g.byTarget[target].frameBytes = p.frameBytes
      if (scenario === 'auth') assert.ok(p.missing === 401 && p.invalid === 401)
      const json = scenario === 'modern' && target !== 'tmcp'
      assert.equal(p.type, json ? 'application/json' : 'text/event-stream')
      if (!json) assert.equal(p.upstreamParser, true)
      samples += g.rounds
      measured += g.rounds * g.calls
    }
  }
  assert.equal(probes.length, 81)
  assert.equal(samples, 405)
  return { host: data.host, probes: probes.length, samples, measured, groups }
}

export function controls(data) {
  const core = series(data, 'core', ['plain', 'auth', 'sdk'], peers)
  const mirror = series(data, 'mirror', ['plain', 'auth', 'sdk'], peers)
  const order = (r) => [r.target, r.scenario]
  assert.deepEqual(data.rows('core').map(order), data.rows('mirror').map(order).reverse())
  const shared = series(
    data,
    'focus',
    ['plain', 'auth', 'sdk', 'modern'],
    ['better', 'better-node-sdk', 'sdk2', 'lovable', 'tanstack', 'lovable-route', 'use'],
  )
  const low = series(data, 'low', ['plain', 'sdk', 'modern'], ['better', 'sdk2', 'sdk2-low'])
  const bridge = series(
    data,
    'bridge',
    ['plain'],
    [
      'better',
      'better-drain',
      'better-read',
      'better-node-sdk',
      'better-web',
      'better-hono',
      'sdk2',
      'sdk2-better',
      'sdk2-web',
      'use',
      'use-node-sdk',
    ],
  ).plain
  const bridgeSdk = series(
    data,
    'bridgeSdk',
    ['sdk'],
    ['better', 'better-drain', 'better-read', 'better-node-sdk', 'better-hono'],
  ).sdk
  const single = series(data, 'tenToOne', ['plain'], scale, 4800, 1).plain
  const hundred = series(data, 'tenToHundred', ['plain'], scale, 4800, 100).plain
  const bridgeChecks = data.rows('bridgeChecks')
  const checks = {
    plain: [...Object.keys(bridge.byTarget), 'lovable-route', 'sdk2-low'],
    sdk: [...Object.keys(bridgeSdk.byTarget), 'sdk2-low'],
  }
  assert.equal(bridgeChecks.length, 19)
  for (const [scenario, names] of Object.entries(checks)) {
    const probes = bridgeChecks.filter((p) => p.scenario === scenario)
    assert.deepEqual(
      probes.map((p) => p.target),
      names,
    )
    assert.ok(
      probes.every(
        (p) =>
          p.ok &&
          p.type === 'text/event-stream' &&
          p.upstreamParser &&
          p.tools === 10 &&
          p.listed === 10 &&
          p.executed === 2 &&
          p.exit === 0,
      ),
    )
  }
  assert.equal(data.rows('scaleChecks').length, 2 * scale.length)
  for (const tools of [1, 100]) {
    const probes = data.rows('scaleChecks').filter((r) => r.tools === tools)
    assert.deepEqual(
      probes.map((p) => p.target),
      scale,
    )
    assert.ok(probes.every((p) => p.ok && p.listed === tools && p.executed === 2 && p.exit === 0))
  }
  const profiles = data
    .file('profiles')
    .map((p) => pick(p, ['target', 'scenario', 'calls', 'nonIdle', 'byGroup', 'inclusiveFiles']))
  assert.deepEqual(
    profiles.map((p) => [p.target, p.scenario]),
    [
      ['better', 'plain'],
      ['better', 'sdk'],
      ['better', 'modern'],
      ['better', 'large'],
      ['sdk2', 'plain'],
    ],
  )
  for (const p of profiles) {
    assert.equal(p.calls, p.scenario === 'large' ? 12000 : 36000)
    assert.ok(Number.isSafeInteger(p.nonIdle) && p.nonIdle > 0)
    assert.equal(
      p.byGroup.reduce((n, g) => n + g.samples, 0),
      p.nonIdle,
    )
    for (const g of [...p.byGroup, ...p.inclusiveFiles]) {
      assert.ok(Number.isSafeInteger(g.samples) && g.samples > 0)
      assert.equal(g.percent, (100 * g.samples) / p.nonIdle)
    }
  }
  const clients = split(data)
  const groups = [
    ...Object.values(core),
    ...Object.values(mirror),
    ...Object.values(shared),
    ...Object.values(low),
    bridge,
    bridgeSdk,
    single,
    hundred,
    clients,
  ]
  const samples = groups.reduce((n, g) => n + g.rounds * Object.keys(g.byTarget).length, 0)
  const measured = groups.reduce((n, g) => n + g.rounds * g.calls * Object.keys(g.byTarget).length, 0)
  return {
    host: data.host,
    samples,
    measured,
    core,
    mirror,
    shared,
    low,
    bridge,
    bridgeSdk,
    single,
    hundred,
    split: clients,
    profiles,
  }
}

function precheck(data) {
  const checks = data.rows('precheck')
  assert.equal(checks.length, queue.length * 2)
  for (const target of queue) {
    const rows = checks.filter((r) => r.target === target)
    assert.deepEqual(
      rows.map((r) => r.scenario),
      ['modern', 'plain'],
    )
    for (const r of rows) {
      assert.equal(r.type, r.scenario === 'modern' && target !== 'tmcp' ? 'application/json' : 'text/event-stream')
      assert.equal(r.toolSchema.properties.message.type, 'string')
      assert.ok(r.callBytes > 0 && r.listBytes > 0)
    }
  }
}

export function clients(data) {
  precheck(data)
  const rows = data.rows('steps')
  assert.equal(rows.length, queue.length)
  const inspector = steps(rows)
  const starts = data.rows('cold')
  const startup = cold(starts)
  const chunks = data.rows('first')
  const chunk = first(chunks)
  const firstSamples = chunks.map((r) => ({
    ...pick(r, ['target', 'round', 'tools', 'executed']),
    windows: [r.warmup, r.sample, r.steady].map((w) => [
      w.count,
      w.duration,
      w.first.p50,
      w.first.p95,
      w.first.p99,
      w.body.p50,
      w.body.p95,
      w.body.p99,
    ]),
  }))
  const stages = Object.fromEntries(
    rows.map((r) => [
      r.target,
      (r.data.result ?? r.data).stages.map((s) =>
        pick(s, ['level', 'elapsedMs', 'ok', 'errors', 'okThroughput', 'latencyMs']),
      ),
    ]),
  )
  const diagnostics = rows.map((r) => ({
    ...pick(r, ['target', 'measured', 'executed', 'warnings']),
    ...pick(r.client, ['cpuUs', 'peakRss']),
  }))
  const coldSamples = Object.fromEntries(
    queue.map((t) => [t, starts.filter((r) => r.target === t && !r.warmup).map((r) => r.ms)]),
  )
  return {
    host: data.host,
    cold: startup.rows,
    coldSamples,
    first: chunk.levels,
    firstSamples,
    steps: inspector.levels,
    stages,
    diagnostics,
  }
}

export function mixed(data) {
  precheck(data)
  const groups = {}
  for (const id of ['drill', 'drill50']) {
    const cfg = data.file(id + '.config')
    const rows = data.rows(id)
    const summary = drill(id, cfg, rows)
    groups[id] = {
      commit: cfg.commit,
      image: cfg.image,
      max: summary.stats.max,
      total: summary.stats.total,
      errors: summary.stats.errors,
      rows: summary.rows,
      runs: rows.map((r) => ({
        ...pick(r, ['target', 'round', 'share', 'assignments', 'cancelled', 'otherErrors']),
        ...pick(r.metrics, ['duration_ms', 'total_ops', 'failed_ops', 'latency_p95_ms', 'latency_p99_ms']),
        calls: r.metrics.by_tool.benchmark_echo,
        executed: r.server.executed,
        score: r.stability.stability_score,
      })),
    }
  }
  assert.equal(groups.drill.image, groups.drill50.image)
  return { host: data.host, ...groups }
}

export function collect(root) {
  const capacity = Object.fromEntries(
    [baseline, release].map((sha) => [
      sha,
      verifyCapacity(lines(join(root, 'comparison-capacity', sha + '.jsonl'))),
    ]),
  )
  assert.equal(capacity[baseline].image, capacity[release].image)
  const capacityImage = read(join(root, 'comparison-capacity/image.txt')).trim()
  assert.match(capacityImage, /^node@sha256:[a-f0-9]{64}$/)
  return {
    release,
    sha256: digest,
    metrics,
    field: field(locate(root, 'field')),
    controls: controls(locate(root, 'controls')),
    clients: clients(locate(root, 'clients')),
    mixed: mixed(locate(root, 'drill')),
    capacity,
    capacityImage,
    versions: versions(join(root, 'comparison-versions')),
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const [root, file] = process.argv.slice(2)
  assert.ok(root && file, 'Pass the artifact directory and an output JSON path')
  const out = collect(root)
  const text = JSON.stringify(out, null, 2).replace(/\[\s*[-.\de+]+(?:,\s*[-.\de+]+)*\s*\]/gi, (m) =>
    m.replace(/\s+/g, ''),
  )
  assert.deepEqual(JSON.parse(text), out)
  writeFileSync(file, text + '\n')
  console.log('Verified', out.field.samples, 'field samples and', out.field.measured, 'measured calls.')
}
