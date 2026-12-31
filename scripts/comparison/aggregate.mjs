import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const read = (file) => readFileSync(file, 'utf8')
export const json = (file) => JSON.parse(read(file))
export const jsonl = (file) =>
  read('data/' + file + '.jsonl')
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s))
export function quantile(list, p = 0.5) {
  const x = [...list].sort((a, b) => a - b)
  assert.ok(x.length)
  const t = (x.length - 1) * p
  const lo = Math.floor(t)
  return x[lo] + (x[Math.ceil(t)] - x[lo]) * (t - lo)
}
