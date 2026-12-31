import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { cpus, totalmem, release, loadavg } from 'node:os'
import { peers, v2 } from './common.mjs'

const [
  file = 'core',
  list = 'plain,auth,sdk',
  targets = 'default',
  n = '12000',
  total = '5',
  k = '10',
  conc = '16',
  seed = '0',
  profile = '',
] = process.argv.slice(2)
const calls = Number(n),
  rounds = Number(total),
  tools = Number(k),
  concurrency = Number(conc)
assert.ok([calls, rounds, tools, concurrency].every((n) => Number.isSafeInteger(n) && n > 0))
const scenarios = list.split(',')
const names =
  targets === 'default'
    ? list === 'modern'
      ? v2
      : ['delay', 'large'].includes(file)
        ? [...peers, 'lovable', 'tanstack']
        : peers
    : targets.split(',')
const path = 'data/' + file + '.jsonl'
assert.ok(!existsSync(path), 'Choose another run name, refusing to overwrite ' + path)
const manifest = {
  file,
  args: process.argv.slice(2),
  started: new Date().toISOString(),
  platform: process.platform,
  arch: process.arch,
  release: release(),
  cpu: cpus()[0]?.model,
  cores: cpus().length,
  memory: totalmem(),
  node: process.version,
  calls,
  rounds,
  tools,
  concurrency,
  scenarios,
  names,
}
writeFileSync('data/' + file + '.config.json', JSON.stringify(manifest, null, 2) + '\n')
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]
const order = (a, i) => {
  const n = a.length
  const offset = (i * Math.max(1, Math.ceil(n / rounds)) + Number(seed)) % n
  const seq = [...a.slice(offset), ...a.slice(0, offset)]
  return i % 2 ? seq.reverse() : seq
}
const mirror =
  file === 'mirror'
    ? readFileSync('data/core.jsonl', 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line))
        .reverse()
    : undefined
if (mirror) assert.equal(mirror.length, names.length * scenarios.length * rounds)
for (let r = 0; r < rounds; r++) {
  const original = mirror?.filter((row) => row.round === rounds - r)
  const sequence = original ? [...new Set(original.map((row) => row.scenario))] : order(scenarios, r)
  for (const [s, scenario] of sequence.entries()) {
    const extended = !['plain', 'auth', 'sdk'].includes(scenario)
    const row = []
    // Rotate the first runner between rounds, reversing the direction each round.
    const next = original
      ? original.filter((row) => row.scenario === scenario).map((row) => row.target)
      : order(names, r + s)
    for (const [index, target] of next.entries()) {
      const at = new Date().toISOString()
      const host = loadavg()
      const output = execFileSync(
        process.execPath,
        [extended ? 'extended.ts' : 'driver.ts', target, scenario, n, conc, k, profile],
        {
          stdio: ['ignore', 'pipe', 'inherit'],
          encoding: 'utf8',
          timeout: 280000,
        },
      )
      const x = JSON.parse(output)
      assert.ok(x.errors === 0 && x.measured === calls && x.rps > 0 && x.p95 > 0 && x.peakRss > 0)
      appendFileSync(path, JSON.stringify({ ...x, at, host, round: r + 1, index: index + 1 }) + '\n')
      row.push(target + ' ' + Math.round(x.rps) + '/' + x.p95.toFixed(2))
    }
    console.log(new Date().toISOString().slice(11, 19), r + 1, scenario, row.join('  '))
  }
}
const data = readFileSync(path, 'utf8')
  .trim()
  .split('\n')
  .map((s) => JSON.parse(s))
assert.equal(data.length, rounds * names.length * scenarios.length)
for (const scenario of scenarios) {
  for (const target of names) {
    const samples = data.filter((d) => d.target === target && d.scenario === scenario)
    assert.equal(samples.length, rounds)
    const m = (k) => median(samples.map((x) => x[k]))
    console.log(
      scenario,
      target,
      Math.round(m('rps')),
      m('p95').toFixed(2),
      (m('peakRss') / 1048576).toFixed(1),
      m('serverUs').toFixed(1),
    )
  }
}
