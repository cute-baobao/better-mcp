import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { pick, seq, file } from './standards.mjs'
import { setTimeout as pause } from 'node:timers/promises'
import assert from 'node:assert/strict'
const [label = 'drill', list = 'default', times = '3', smoke = 'no', era = '2026-07-28'] = process.argv.slice(2)
const image = process.env.DRILL_IMAGE || 'node:24.15.0-bookworm-slim'
const path = resolve(process.env.DRILL_BIN || '../drill')
const roster = pick(list),
  save = file(label)
const context = process.env.DRILL_DOCKER_CONTEXT || 'default'
function docker(...args) {
  return execFileSync('docker', ['--context', context, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 12000000,
    timeout: 145000,
  }).trim()
}
const manifest = docker('image', 'inspect', image, '--format', '{{.Id}} {{.Os}} {{.Architecture}}')
assert.ok(manifest.includes('linux arm64'), manifest)
const toMount = (src, dst) => ['--mount', 'type=bind,src=' + src + ',dst=' + dst + ',readonly']
const base = JSON.parse(readFileSync('drill-config.json'))
base.target.protocol_version = era
if (label === 'drill50' || label === 'soaktest') {
  assert.equal(smoke, 'no')
  const ramp = base.stages[2]
  ramp.duration_ms = 12500
  base.stages.push({
    ...structuredClone(ramp),
    stage_id: 'stg_0000000000000004',
    stage: 'soak',
    duration_ms: 2500,
    stop_conditions: [{ ...ramp.stop_conditions[0], id: 'soak_error_rate', window_ms: 2000 }],
  })
}
if (smoke === 'yes')
  for (const [i, s] of base.stages.entries()) {
    s.duration_ms = [1000, 1800, 3000][i]
    s.load.target_vus = [1, 2, 10][i]
    for (const rule of s.stop_conditions) rule.window_ms = 1000
  }
const commit = readFileSync(path + '/commit', 'utf8').trim()
assert.equal(commit, '284244af63efb109959ccf3cecea0000bad3bfe3')
const conf = 'data/' + label + '.config.json'
assert.ok(!existsSync(conf))
writeFileSync(conf, JSON.stringify({ image, manifest, commit, roster, rounds: +times, base }, null, 2) + '\n')
async function slot(target, index, round) {
  const ids = []
  function start(net, execution, runOpts, params) {
    const id = docker(
      'run',
      '--rm',
      '--detach',
      '--network',
      net,
      '--user',
      'node',
      '--cap-drop',
      'ALL',
      '--read-only',
      '--security-opt=no-new-privileges',
      '--tmpfs',
      '/tmp:rw,noexec,nosuid,size=512m',
      '--workdir',
      '/tmp',
      '--entrypoint',
      execution,
      '--platform',
      'linux/arm64',
      ...runOpts,
      image,
      ...params,
    )
    assert.match(id, /^[a-f0-9]{64}$/)
    ids.push(id)
    return id
  }
  const at = new Date().toISOString()
  try {
    const control = start(
      'none',
      '/controller',
      [...toMount(path + '/controller', '/controller'), ...toMount(resolve('drill-control.mjs'), '/control.mjs')],
      ['--addr=127.0.0.1:8080', '--insecure', '--rate-limit=0', '--allow-private-networks=127.0.0.1/32'],
    )
    const net = 'container:' + control
    const server = start(
      net,
      'node',
      [
        ...toMount(process.cwd(), '/arena'),
        '-e',
        'NODE_ENV=production',
        '-e',
        'MCP_USE_ANONYMIZED_TELEMETRY=false',
        '-e',
        'DO_NOT_TRACK=1',
        '-e',
        'MASTRA_TELEMETRY_DISABLED=1',
      ],
      ['/arena/drill-service.mjs', target],
    )
    let ready
    for (let j = 0; j < 100; j++) {
      let line = docker('logs', server)
        .split('\n')
        .find((line) => line.startsWith('ready:'))
      if (line) {
        ready = JSON.parse(line.slice(6))
        break
      }
      await pause(180)
    }
    assert.ok(ready, 'Failed to start ' + target)
    const { url, stats, node, arch } = ready
    assert.equal(node, 'v24.15.0')
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/)
    assert.match(stats, /^http:\/\/127\.0\.0\.1:\d+$/)
    const config = structuredClone(base)
    config.target.url = url
    config.environment.allowlist.allowed_targets[0].value = url
    const worker = start(net, '/worker', toMount(path + '/worker', '/worker'), [
      '--control-plane=http://127.0.0.1:8080',
      '--allow-private-networks=127.0.0.1/32',
      '--max-vus=100',
      '--poll-interval=100ms',
    ])
    const result = JSON.parse(docker('exec', control, 'node', '/control.mjs', JSON.stringify({ config, stats })))
    const { metrics: m, run, stability, server: app } = result
    const events = spawnSync('docker', ['--context', context, 'logs', worker], { encoding: 'utf8', timeout: 5000 })
    assert.equal(events.status, 0)
    const assignments = [
      ...(events.stdout + events.stderr).matchAll(/stage=(\w+) lease=\S+ vus=(\d+)-(\d+) duration=(\d+)ms/g),
    ].map(([, stage, from, to, ms]) => ({ stage, from: +from, to: +to, ms: +ms }))
    const cancelled = (result.errors?.signatures || [])
      .filter(
        (s) =>
          s.pattern === 'operation cancelled' ||
          (s.pattern === 'HTTP <NUM>: operation cancelled' && s.sample_error === 'HTTP 200: operation cancelled'),
      )
      .reduce((sum, s) => sum + s.count, 0)
    const share = m.by_tool?.benchmark_echo?.total_ops / m.total_ops
    if (base.stages.length === 4)
      assert.ok(
        assignments.some((a) => a.stage === 'soak' && a.from === 0 && a.to === 50),
        'Missing 50-VU allocation',
      )
    const record = {
      at,
      round,
      index,
      target,
      node,
      arch,
      assignments,
      cancelled,
      otherErrors: m.failed_ops - cancelled,
      share,
      ...result,
    }
    save(record)
    console.log(
      new Date().toISOString().slice(11, 19),
      round,
      target,
      run.state,
      m.total_ops,
      m.failed_ops,
      Math.round(m.throughput),
      m.latency_p95_ms,
      m.latency_p99_ms,
      stability.stability_score,
      app.executed,
      'share',
      share,
      'cancel',
      cancelled,
      'vus',
      assignments.map((a) => a.to).join(','),
    )
    if (
      run.state !== 'completed' ||
      !(share > 0.87 && share < 0.93) ||
      !assignments.length ||
      !m.total_ops ||
      m.operations_truncated ||
      !app.executed ||
      stability.data_truncated ||
      stability.protocol_error_rate !== 0 ||
      m.failed_ops !== cancelled
    ) {
      console.log(JSON.stringify({ run, history: result.history, errors: result.errors }).slice(0, 1300))
      throw Error('Incomplete or failed workload')
    }
  } catch (e) {
    for (const id of ids)
      try {
        console.log(docker('logs', '--tail', '6', id).slice(-850))
      } catch {}
    throw e
  } finally {
    for (const id of ids.reverse())
      try {
        docker('stop', '--time', '1', id)
      } catch (e) {
        if (!String(e).includes('No such container')) throw e
      }
  }
}
for (let i = 0; i < +times; i++)
  for (const [index, target] of seq(roster, Math.ceil(roster.length / +times) * i).entries())
    await slot(target, index, i + 1)
