import assert from 'node:assert/strict'
import { readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { fixture, run } from './cli-helpers.ts'

test('doctor and validate classify configuration without echoing arbitrary import errors', { timeout: 30000 }, async t => {
  const dir = await fixture(t)
  const file = join(dir, 'mcp.ts')
  const check = async (code: number, issue: string, location: string, source?: string) => {
    if (source) await writeFile(file, source)
    const report = await run(dir, ['doctor'], code)
    const message = report.result.diagnostics[0]
    assert.equal(message.code, issue)
    assert.equal(message.severity, code ? 'error' : 'warning')
    assert.equal(message.location, location)
    assert.ok(message.fix.length)
    assert.doesNotMatch(JSON.stringify(report), /private-import|private-path/)
  }
  await check(2, 'ENTRY_NOT_FOUND', '--entry')
  const valid = "import { defineMcp } from '@redbao/better-mcp';"
  const tools = (value: string) => valid + "export const mcp = defineMcp({ name: 'app', tools: " + value + ' })'
  await check(2, 'IMPORT_FAILED', '--entry', "console.log('private-import'); throw new Error('private-import')")
  await check(2, 'MODULE_NOT_FOUND', '--entry', "import 'private-path-missing'")
  await check(1, 'INVALID_EXPORT', '--entry', 'export const mcp = { stdio() {} }')
  await check(1, 'INVALID_TOOL_NAME', 'tools.bad name', tools("{ 'bad name': () => 1 }"))
  await check(1, 'INVALID_TOOL', 'tools.missing', tools('{ missing: {} }'))
  await check(1, 'INVALID_SCHEMA', 'tools.read.input', tools("{ read: { input: { x: 'wrong' }, execute() {} } }"))
  await check(1, 'AUTH_REQUIRED', 'tools.save', tools("{ save: { scopes: ['write'], execute() {} } }"))
  await check(0, 'ANNOTATIONS_MISSING', 'tools.read.annotations', tools('{ read: () => 1 }'))
  const healthy = tools('{ read: { annotations: { readOnlyHint: true }, execute() {} } }')
  await writeFile(file, healthy)
  const report = await run(dir, ['doctor'])
  assert.deepEqual(report.result, { importsEntry: true, diagnostics: [] })
  await writeFile(file, 'await new Promise(() => setInterval(() => {}, 1000))')
  const timeout = await run(dir, ['validate', '--timeout', '100'], 2)
  assert.equal(timeout.result.diagnostics[0].code, 'IMPORT_TIMEOUT')
  await run(dir, ['validate', '--timeout', '-1'], 2)
})

test('validate pinpoints the invalid definition without executing or listing protected tools', async t => {
  const dir = await fixture(t)
  const file = join(dir, 'mcp.ts')
  for (const [code, source] of [
    ['INVALID_SCHEMA', "{ read: { input: { q: 'wrong' }, execute() {} } }"],
    ['INVALID_TOOL_NAME', '{ constructor: () => 1 }'],
    ['AUTH_REQUIRED', "{ write: { scopes: ['edit'], execute() {} } }"],
  ]) {
    await writeFile(file, "import { defineMcp } from '@redbao/better-mcp'; export default defineMcp({ name: 'app', tools: " + source + ' })')
    const report = await run(dir, ['validate'], 1)
    assert.equal(report.result.diagnostics[0].code, code)
    assert.equal(report.kind, 'check_failed')
    assert.equal(report.result.importsEntry, true)
  }
  await writeFile(file, `
    import { defineMcp } from '@redbao/better-mcp'
    import { bearer } from '@redbao/better-mcp/auth'
    export default defineMcp({ name: 'app', auth: bearer(() => null), tools: { hiddenName: () => 1 } })
  `)
  for (const command of ['doctor', 'validate']) {
    const report = await run(dir, [command])
    assert.equal(report.result.diagnostics[0].code, 'AUTH_HTTP_ONLY')
    assert.doesNotMatch(JSON.stringify(report), /hiddenName/)
  }
})

test('new commands reject invalid flags and positional arguments with exit 2', async t => {
  const dir = await fixture(t)
  for (const args of [['doctor', 'other'], ['validate', '--protocol', 'modern'], ['explain'], ['export', 'all'],
    ['generate', 'other'], ['generate', 'cases', '--tool', ''], ['inspect', '--out', 'new.json']]) {
    await run(dir, args, 2)
  }
  assert.deepEqual(await readdir(dir), [])
})
