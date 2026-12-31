import assert from 'node:assert/strict'
import { readFile, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { fixture, run } from './cli-helpers.ts'

test('agent commands call no tools, create exclusive drafts and replay reviewed cases', { timeout: 30000 }, async t => {
  const dir = await fixture(t)
  const file = join(dir, 'draft.json')
  const counter = join(dir, 'writes')
  await writeFile(counter, '')
  await writeFile(join(dir, 'mcp.ts'), `
    import { defineMcp } from '@redbao/better-mcp'
    import { z } from 'zod'
    import { appendFileSync } from 'node:fs'
    console.log('top-level log')
    export default defineMcp({ name: 'app', tools: {
      add: {
        annotations: { readOnlyHint: false },
        input: { a: z.number(), b: z.number() },
        execute: ({a, b}) => { appendFileSync(${JSON.stringify(counter)}, 'x'); return a + b },
      },
      lookup: { input: { id: z.string().regex(/^[a-z]{5}$/) }, execute: () => 0 },
    } })
  `)
  for (const cmd of ['doctor', 'validate']) await run(dir, [cmd])
  const inspect = await run(dir, ['inspect'])
  const exported = await run(dir, ['export'])
  assert.deepEqual(exported, await run(dir, ['export']))
  assert.deepEqual(exported.result.tools, inspect.result.tools)
  assert.deepEqual((await run(dir, ['explain', 'add'])).result.tool, inspect.result.tools[0])
  await run(dir, ['explain', 'missing'], 1)
  const manual = await run(dir, ['generate', 'cases', '--tool', 'lookup'])
  assert.deepEqual(manual.result.manual, ['lookup/id'])
  assert.equal(manual.result.cases[0].params.arguments.id, '<REVIEW>')
  const generated = await run(dir, ['generate', 'cases', '--tool', 'add', '--out', file])
  assert.equal(generated.result.requiresReview, true)
  assert.deepEqual(generated.result.manual, [])
  const data = await readFile(file, 'utf8')
  assert.deepEqual(JSON.parse(data), generated.result.cases)
  assert.deepEqual(generated.result.cases.map((c: { expect: { kind: string } }) => c.expect.kind),
    ['success', 'tool_error', 'tool_error', 'rpc_error'])
  await run(dir, ['generate', 'cases', '--out', file], 2)
  const link = join(dir, 'link.json')
  await symlink(file, link)
  await run(dir, ['generate', 'cases', '--out', link], 2)
  assert.equal(await readFile(file, 'utf8'), data)
  assert.equal(await readFile(counter, 'utf8'), '')
  const reviewed = JSON.parse(data)
  assert.deepEqual(reviewed[0].params, { name: 'add', arguments: { a: 1, b: 1 } })
  reviewed[0].expect.equals = { '/result/content/0/text': '2' }
  await writeFile(file, JSON.stringify(reviewed))
  assert.equal((await run(dir, ['cases', file])).result.passed, 4)
  assert.equal(await readFile(counter, 'utf8'), 'x')
})
