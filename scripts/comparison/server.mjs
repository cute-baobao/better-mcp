import { fixture } from './adapters.mjs'
import { performance } from 'node:perf_hooks'
import { writeFileSync } from 'node:fs'
const [target, scenario, tools, profile] = process.argv.slice(2)
const wire = []
if (process.env.INSPECT_WIRE === '1') {
  const { channel } = await import('node:diagnostics_channel')
  const requests = channel('http.server.request.start')
  const onRequest = ({ request }) => {
    const h = request.headers
    wire.push({
      verb: request.method,
      method: h['mcp-method'] || null,
      version: h['mcp-protocol-version'] || null,
      session: Boolean(h['mcp-session-id']),
    })
    if (wire.length === 10) requests.unsubscribe(onRequest)
  }
  requests.subscribe(onRequest)
}
const start = performance.now()
const service = await fixture({ target, scenario, tools: Number(tools) })
const initMs = performance.now() - start
let cpu, elapsed, before, elu, inspector
process.once('disconnect', async () => {
  const bail = setTimeout(() => process.exit(3), 5000)
  try {
    await service.close()
  } finally {
    clearTimeout(bail)
  }
  process.exit(0)
})
const post = (method, options = {}) =>
  new Promise((resolve, reject) => inspector.post(method, options, (e, data) => (e ? reject(e) : resolve(data))))
process.on('message', async (message) => {
  if (message === 'go') {
    if (profile) {
      const { Session } = await import('node:inspector')
      inspector = new Session()
      inspector.connect()
      await post('Profiler.enable')
      await post('Profiler.setSamplingInterval', { interval: 500 })
      await post('Profiler.start')
    }
    before = service.stats().executed
    cpu = process.cpuUsage()
    elapsed = performance.now()
    elu = performance.eventLoopUtilization()
    process.send({ go: true })
    return
  }
  const serverCpu = process.cpuUsage(cpu)
  const wall = performance.now() - (elapsed || start)
  const utilization = performance.eventLoopUtilization(elu).utilization
  const { executed } = service.stats()
  if (inspector) {
    const { profile: raw } = await post('Profiler.stop')
    inspector.disconnect()
    writeFileSync(profile, JSON.stringify(raw))
  }
  global.gc?.()
  process.send({
    heapAfterGc: process.memoryUsage().heapUsed,
    peakRss: process.resourceUsage().maxRSS * 1024,
    executed,
    ...(wire.length && { wire }),
    measured: executed - (before ?? 0),
    cpuUs: serverCpu.user + serverCpu.system,
    wall,
    utilization,
  })
})
process.send({ url: service.url, initMs })
