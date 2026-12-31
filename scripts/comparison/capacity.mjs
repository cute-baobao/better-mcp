import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const rows = readFileSync(process.argv[2], 'utf8')
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line))
const { seconds, initial, image } = rows[0]
const { completed, killed } = rows.at(-1)
const final = rows.at(-2)
assert.equal(seconds, 900)
assert.ok(image.startsWith('sha256:'))
assert.equal(killed, 'false')
assert.equal(final.errors, 0)
assert.equal(final.completed, completed)
assert.ok(completed > 0)
assert.ok(rows.at(-3).elapsed >= 900)
let previous = 0
for (const row of [initial, ...rows.slice(1, -1)]) {
  assert.equal(row.node, 'v22.24.0')
  assert.equal(+row.max, 128 * 2 ** 20)
  assert.ok(+row.peak > 0)
  assert.match(row.events, /^oom 0$/m)
  assert.match(row.events, /^oom_kill 0$/m)
  if (row.completed != null) {
    assert.ok(row.completed >= previous)
    previous = row.completed
  }
}
console.log('Validated 15 minutes under the 128 MiB cgroup limit.', completed, 'completed.')
