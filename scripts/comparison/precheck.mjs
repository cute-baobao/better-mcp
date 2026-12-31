import { check, withServer, pick, file } from './standards.mjs'
import assert from 'node:assert/strict'
const [name = 'precheck', list = 'default', modes = 'modern,plain'] = process.argv.slice(2)
const save = file(name)
for (const target of pick(list))
  for (const scenario of modes.split(',')) {
    try {
      const checked = await withServer(target, 'echo', 1, async ({ url, stats }) => {
        const res = await check(url, scenario)
        assert.equal((await stats()).executed, 1)
        return res
      })
      console.log(target, scenario, checked.type, checked.callBytes, checked.listBytes)
      save({ target, ...checked })
    } catch (e) {
      console.error(target, scenario, String(e).slice(0, 240))
      process.exitCode = 1
    }
  }
