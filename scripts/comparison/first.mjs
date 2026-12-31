import { performance } from 'node:perf_hooks'
import assert from 'node:assert/strict'
import { request, verify, decode } from './common.mjs'
import { withServer, pick, started, dist, file, seq } from './standards.mjs'
const [label = 'first', list = 'default', rounds = '5'] = process.argv.slice(2)
const roster = pick(list),
  save = file(label)
async function block(target, tools, round, index) {
  const meta = started()
  return withServer(target, 'typed', tools, async ({ url, stats }) => {
    let id = 0
    async function measure(ms) {
      const start = performance.now(),
        latency = [],
        complete = []
      do {
        const options = request('typed', ++id, false)
        const t = performance.now()
        const res = await fetch(url, options)
        const stream = res.body.getReader()
        const { value, done } = await stream.read()
        const first = performance.now()
        assert.ok(!done && value.length > 0)
        const chunks = [value]
        for (;;) {
          const block = await stream.read()
          if (block.done) break
          chunks.push(block.value)
        }
        stream.releaseLock()
        const end = performance.now()
        assert.equal(res.status, 200)
        const type = res.headers.get('content-type')?.split(';')[0]
        assert.equal(type, 'text/event-stream')
        const message = decode(Buffer.concat(chunks).toString(), type, id)
        verify(message, 'typed', id)
        latency.push(first - t)
        complete.push(end - t)
      } while (performance.now() - start < ms || latency.length < 5)
      return {
        count: latency.length,
        duration: performance.now() - start,
        first: dist(latency),
        body: dist(complete),
      }
    }
    const warmup = await measure(50)
    const sample = await measure(300)
    const steady = await measure(1250)
    const { executed } = await stats()
    assert.equal(executed, warmup.count + sample.count + steady.count)
    save({ ...meta, round, index, target, tools, warmup, sample, steady, executed })
    console.log(round, target, tools, sample.count, sample.first.p50.toFixed(3), steady.first.p50.toFixed(3))
  })
}
for (let r = 0; r < +rounds; r++)
  for (const n of seq([1, 30], r))
    for (const [index, target] of seq(roster, r * 2 + n).entries()) await block(target, n, r + 1, index)
