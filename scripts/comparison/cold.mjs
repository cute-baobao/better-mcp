import { withServer, launch, started, dist, file, pick, seq } from './standards.mjs'
const [name = 'cold', list = 'default', n = '100', warm = '10'] = process.argv.slice(2)
const roster = pick(list),
  save = file(name)
const samples = Object.fromEntries(roster.map((t) => [t, []]))
for (let i = 0; i < +n + +warm; i++) {
  for (const [index, target] of seq(roster, i).entries()) {
    const info = started()
    const ms = await withServer(target, 'echo', 1, launch)
    const round = i - Number(warm) + 1
    save({ ...info, target, index, round, warmup: round <= 0, ms })
    if (round > 0) samples[target].push(ms)
  }
  if ((i + 1) % 10 === 0) console.log('TCP connect set', i + 1)
}
for (const t of roster) console.log(t, dist(samples[t]))
