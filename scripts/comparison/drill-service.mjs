import { createServer } from 'node:http'
import { once } from 'node:events'
import { fixture } from './adapters.mjs'
const app = await fixture({ target: process.argv[2], scenario: 'echo', tools: 1 })
const stats = createServer((req, res) =>
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(app.stats())),
)
stats.listen(0, '127.0.0.1')
await once(stats, 'listening')
console.log(
  'ready:' +
    JSON.stringify({
      url: app.url,
      stats: 'http://127.0.0.1:' + stats.address().port,
      node: process.version,
      arch: process.arch,
    }),
)
process.once('SIGTERM', async () => {
  stats.close()
  await app.close()
  process.exit(0)
})
