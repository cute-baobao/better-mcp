import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { defineMcp } from '@redbao/better-mcp'
import { bearer } from '@redbao/better-mcp/auth'
import { fixture, run } from './cli-helpers.ts'

test('HTTP CLI uses Test Lab with the current identity for discovery, calls, cases and diffs', async t => {
  const dir = await fixture(t)
  const key = randomBytes(32).toString('hex')
  const credentials = { MCP_LAB_BEARER: key }
  let editor = false
  const mcp = defineMcp({
    name: 'private',
    auth: bearer(value => value === key ? { user: { id: 'reader' }, scopes: editor ? ['write'] : [] } : null),
    tools: {
      profile: { execute: (_, ctx) => ctx.user },
      rename: { scopes: ['write'], execute: () => 'updated' },
    },
  })
  t.after(() => mcp.close())
  await mcp.listen(0)
  assert.ok(mcp.url)
  const url = ['--url', mcp.url]
  const missing = await run(dir, [...url, 'inspect'], 2)
  assert.equal(missing.kind, 'auth_error')
  assert.equal(missing.error.http, 401)
  const check = (args: string[], code = 0) => run(dir, [...url, ...args], code, '', credentials)
  const before = await check(['snapshot'])
  assert.deepEqual(before.result.tools.map((t: { name: string }) => t.name), ['profile'])
  await writeFile(join(dir, 'snapshot.json'), JSON.stringify(before))
  assert.deepEqual((await check(['call', 'profile'])).result.structuredContent, { id: 'reader' })
  await writeFile(join(dir, 'mcp-cases.json'), JSON.stringify([{
    method: 'tools/call', params: { name: 'rename', arguments: {} },
  }]))
  assert.equal((await check(['cases'], 1)).result.cases[0].http, 403)
  editor = true
  assert.deepEqual((await check(['diff', 'snapshot.json'], 1)).result.added, ['rename'])
  assert.equal((await check(['cases'])).result.passed, 1)
})

test('authorized HTTP catalog drives diagnostics, explain, export and drafts with no hidden names', { timeout: 30000 }, async t => {
  const dir = await fixture(t)
  const key = randomBytes(32).toString('hex')
  let calls = 0
  const mcp = defineMcp({
    name: 'scoped', auth: bearer(token => token === key ? { user: {}, scopes: ['read'] } : null),
    tools: {
      read: { annotations: { readOnlyHint: true }, execute: () => ++calls },
      hiddenWrite: { scopes: ['write'], execute: () => ++calls },
    },
  })
  t.after(() => mcp.close())
  await mcp.listen(0)
  const base = ['--url', mcp.url!]
  const check = async (args: string[], code = 0) => {
    const report = await run(dir, [...base, ...args], code, '', { MCP_LAB_BEARER: key })
    assert.doesNotMatch(JSON.stringify(report), /hiddenWrite/)
    return report
  }
  const denied = await run(dir, [...base, 'doctor'], 2)
  assert.equal(denied.result.diagnostics[0].code, 'DISCOVERY_FAILED')
  for (const cmd of ['doctor', 'validate']) {
    const report = await check([cmd])
    assert.deepEqual(report.result, { importsEntry: false, diagnostics: [] })
  }
  const { result } = await check(['inspect'])
  assert.deepEqual((await check(['export'])).result.tools, result.tools)
  assert.deepEqual((await check(['explain', 'read'])).result.tool, result.tools[0])
  await check(['explain', 'hiddenWrite'], 1)
  await check(['generate', 'cases', '--tool', 'hiddenWrite'], 1)
  const generated = await check(['generate', 'cases'])
  assert.equal(generated.result.cases.length, 2)
  assert.equal(calls, 0)
})
