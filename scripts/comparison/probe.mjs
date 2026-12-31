import { probe, peers, v2 } from './common.mjs'
import { appendFileSync } from 'node:fs'
const [scenarios = 'plain', targets = 'default', out = 'data/probes.jsonl', size = '10'] = process.argv.slice(2)
for (const scenario of scenarios.split(',')) {
  const all = targets === 'default' ? (scenario === 'modern' ? v2 : peers) : targets.split(',')
  for (const target of all) {
    const r = await probe(target, scenario, Number(size))
    console.log(
      target,
      scenario,
      r.ok,
      r.listed,
      r.type,
      r.frameBytes,
      r.upstreamParser,
      r.missing ?? '',
      r.error ?? '',
    )
    if (!r.ok || (r.type === 'text/event-stream' && !r.upstreamParser)) process.exitCode = 1
    appendFileSync(out, JSON.stringify(r) + '\n')
  }
}
