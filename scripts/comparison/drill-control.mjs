import { setTimeout as pause } from 'node:timers/promises'
import assert from 'node:assert/strict'
const { config, stats } = JSON.parse(process.argv[2])
const api = async (path, payload) => {
  const res = await fetch('http://127.0.0.1:8080' + path, {
    ...(payload
      ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) }
      : {}),
    signal: AbortSignal.timeout(15000),
  })
  const text = await res.text()
  if (!res.ok) throw Error(path + ' ' + res.status + ' ' + text.slice(0, 1700))
  return text ? JSON.parse(text) : {}
}
let ready = false
for (let i = 0; i < 45; i++) {
  if ((await api('/workers')).workers?.length) {
    ready = true
    break
  }
  await pause(200)
}
assert.ok(ready, 'Missing worker')
const { run_id } = await api('/runs', { config })
const path = '/runs/' + run_id
const history = []
await api(path + '/start', { actor: 'benchmark' })
let current, prior
const start = Date.now()
while (Date.now() - start < 105000) {
  current = await api(path)
  if (current.state !== prior) {
    history.push({ state: current.state, t: Date.now() - start })
    prior = current.state
  }
  if (['completed', 'failed', 'aborted', 'preflight_failed'].includes(current.state)) break
  await pause(250)
}
await pause(800)
const result = {
  history,
  run: current,
  metrics: await api(path + '/metrics?include_time_series=true'),
  stability: await api(path + '/stability'),
  server: await (await fetch(stats, { signal: AbortSignal.timeout(3000) })).json(),
}
if (current.state !== 'completed' || result.metrics.failed_ops > 0)
  result.errors = await api(path + '/errors/signatures')
console.log(JSON.stringify(result))
