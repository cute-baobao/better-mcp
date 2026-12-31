import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'

function group(frame) {
  const { url, functionName: name } = frame
  if (name === '(idle)') return 'idle'
  if (name === '(garbage collector)') return 'GC'
  if (url.includes('/node_modules/@modelcontextprotocol/')) return 'SDK'
  if (url.includes('/node_modules/zod/')) return 'Zod'
  if (url.includes('/release/package/')) return 'better-mcp'
  if (url.includes('undici')) return 'Fetch'
  if (url.includes('/webstreams/')) return 'Web Streams'
  if (/streams?\/|^node:stream/.test(url)) return 'Node streams'
  if (url.includes('_http') || url.includes('node:net') || url.includes('stream_base_commons'))
    return 'Node HTTP / TCP'
  if (url.includes('abort_controller') || url.includes('event_target') || url === 'node:events')
    return 'Events / abort'
  if (url.includes('timers') || url.includes('async_hooks') || url.includes('/task_queues'))
    return 'Timers / hooks'
  if (url.startsWith('node:')) return 'Other Node'
  if (name === '(program)' || name === '(root)') return 'V8'
  return 'Other'
}
function readProfile(path) {
  const dir = pathToFileURL(process.cwd()).href
  const raw = JSON.parse(readFileSync(path, 'utf8').replaceAll(dir, 'file:///comparison'))
  writeFileSync(path, JSON.stringify(raw))
  const bySite = {}
  const byGroup = {}
  const nodes = new Map(raw.nodes.map((n) => [n.id, n]))
  const walk = new Map()
  for (const node of raw.nodes) for (const id of node.children || []) walk.set(id, node.id)
  const paths = {}
  let all = 0
  for (const id of raw.samples) {
    const frame = nodes.get(id).callFrame
    const key = group(frame)
    byGroup[key] = (byGroup[key] || 0) + 1
    if (key === 'idle') continue
    all++
    const site =
      (frame.functionName || '[anonymous]') +
      ' · ' +
      frame.url.replace('file:///comparison/', '') +
      ':' +
      (frame.lineNumber + 1)
    bySite[site] = (bySite[site] || 0) + 1
    let chain = id
    const seen = new Set()
    while (chain) {
      const node = nodes.get(chain)
      const fr = node.callFrame
      if (fr.url.includes('/release/package/dist/')) {
        const name = fr.url.split('/dist/')[1]
        if (!seen.has(name)) {
          paths[name] = (paths[name] || 0) + 1
          seen.add(name)
        }
      }
      chain = walk.get(chain)
    }
  }
  const sort = (d) =>
    Object.entries(d)
      .filter(([k]) => k !== 'idle')
      .sort((a, b) => b[1] - a[1])
      .map(([name, samples]) => ({ name, samples, percent: (100 * samples) / all }))
  return {
    file: path,
    nonIdle: all,
    total: raw.samples.length,
    byGroup: sort(byGroup),
    bySite: sort(bySite).slice(0, 40),
    inclusiveFiles: sort(paths),
  }
}
const path = 'data/profiles.json'
assert.ok(!existsSync(path))
const results = []
for (const [target, scenario] of [
  ['better', 'plain'],
  ['better', 'sdk'],
  ['better', 'modern'],
  ['better', 'large'],
  ['sdk2', 'plain'],
]) {
  const name = 'data/' + target + '-' + scenario + '.cpuprofile'
  const driver = ['plain', 'sdk'].includes(scenario) ? 'driver.ts' : 'extended.ts'
  const run = JSON.parse(
    execFileSync(
      process.execPath,
      [driver, target, scenario, scenario === 'large' ? '12000' : '36000', '16', '10', name],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
    ),
  )
  const info = readProfile(name)
  results.push({ target, scenario, calls: run.calls, ...info })
  console.log(
    target,
    scenario,
    info.nonIdle,
    info.byGroup
      .slice(0, 6)
      .map((x) => x.name + ' ' + x.percent.toFixed(1))
      .join(' | '),
  )
}
writeFileSync(path, JSON.stringify(results, null, 2) + '\n')
