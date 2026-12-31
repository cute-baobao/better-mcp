import { readdirSync, readFileSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const root = (process.argv[2] || '../drill/src') + '/'
const list = readdirSync(root, { recursive: true })
  .filter(
    (path) =>
      /\.go$|^go\.(mod|sum)$|^internal\/web\/dist\/|^schemas\/.+\/v1.json$/.test(path) &&
      statSync(root + path).isFile(),
  )
  .sort()
const hash = createHash('sha256')
for (const path of list)
  hash
    .update(path)
    .update('\0')
    .update(readFileSync(root + path))
    .update('\0')
assert.equal(list.length, 188)
assert.equal(hash.digest('hex'), '731fc88c4393bd913ac9c340ba626728775f36ee246bed3e6c5a6b273a054873')
console.log('Verified MCP Drill sources, schemas and Go module locks')
