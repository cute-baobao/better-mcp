import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

export function verifyCapacity(rows) {
  const { seconds, initial, image } = rows[0]
  const samples = rows.slice(1, -2)
  assert.equal(samples.length, 15)
  for (const [i, s] of samples.entries()) {
    assert.ok(
      Number.isSafeInteger(s.elapsed) && s.elapsed >= (i + 1) * 60 && s.elapsed < (i + 2) * 60,
      'Missing minute ' + (i + 1),
    )
    assert.ok(Number.isSafeInteger(s.completed) && s.completed > (samples[i - 1]?.completed ?? 0), 'No progress')
  }
  const { completed, killed } = rows.at(-1)
  const final = rows.at(-2)
  assert.equal(seconds, 900)
  assert.ok(image.startsWith('sha256:'))
  assert.equal(killed, 'false')
  assert.equal(final.errors, 0)
  assert.equal(final.completed, completed)
  assert.ok(Number.isSafeInteger(completed) && completed > 0)
  assert.ok(rows.at(-3).elapsed >= 900)
  let previous = 0,
    peak = 0
  for (const row of [initial, ...rows.slice(1, -1)]) {
    assert.equal(row.node, 'v22.24.0')
    assert.equal(+row.max, 128 * 2 ** 20)
    assert.ok(Number.isSafeInteger(+row.peak) && +row.peak > 0 && +row.peak >= peak)
    peak = +row.peak
    assert.match(row.events, /^oom 0$/m)
    assert.match(row.events, /^oom_kill 0$/m)
    if (row.completed != null) {
      assert.ok(row.completed >= previous)
      previous = row.completed
    }
  }
  return {
    seconds,
    image,
    node: initial.node,
    completed,
    killed,
    errors: final.errors,
    peak: +final.peak,
    max: +initial.max,
    events: final.events,
    samples: samples.map((r) => [r.elapsed, r.completed, +r.peak]),
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const rows = readFileSync(process.argv[2], 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  const { completed } = verifyCapacity(rows)
  console.log('Validated 15 minutes under the 128 MiB cgroup limit.', completed, 'completed.')
}
