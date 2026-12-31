import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import { defineMcp } from '@redbao/better-mcp'
import { bearer } from '@redbao/better-mcp/auth'

const cli = resolve(import.meta.dirname, '../dist/cli/index.js')
const entry = resolve(import.meta.dirname, '../examples/mcp.ts')

async function fixture(t: TestContext) {
  // Keep ESM self-references in scope without adding transient files to the test TypeScript project.
  const dir = await mkdtemp(join(import.meta.dirname, '..', 'agent project-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

async function run(cwd: string, args: string[], code = 0, stdin = '', credentials: Record<string, string> = {}) {
  const { status, stdout, stderr } = await new Promise<{ status: number | string | undefined; stdout: string; stderr: string }>(resolve => {
    const proc = execFile(process.execPath, [cli, ...args], {
      cwd, timeout: 10000, env: {
        ...process.env, TMPDIR: cwd, MCP_LAB_BEARER: '', MCP_LAB_HEADERS: '', ...credentials,
      },
    }, (error, stdout, stderr) => resolve({ status: error?.code ?? 0, stdout, stderr }))
    proc.stdin!.end(stdin)
  })
  for (const value of Object.values(credentials)) {
    assert.ok(!(stderr + stdout).includes(value), 'CLI output exposed credentials')
  }
  assert.equal(status, code, stderr + stdout)
  assert.equal(stdout.trim().split('\n').length, 1)
  const report = JSON.parse(stdout)
  assert.equal(report.ok, code === 0)
  assert.ok(!(await readdir(cwd)).some(file => file.startsWith('better-mcp-')))
  return report
}

test('init preserves existing guidance and creates a working MCP Test Lab project', async t => {
  const dir = await fixture(t)
  const file = join(dir, 'AGENTS.md')
  await writeFile(file, 'Keep these instructions.')
  const init = await run(dir, ['init'])
  assert.deepEqual(init.result.files, ['mcp.ts', 'mcp-cases.json', 'AGENTS.md'])
  const content = await readFile(file, 'utf8')
  assert.match(content, /^Keep these instructions\./)
  assert.match(content, /better-mcp inspect/)
  assert.deepEqual((await run(dir, ['agent-init'])).result.files, [])
  assert.equal(await readFile(file, 'utf8'), content)
  const report = await run(dir, ['cases'])
  assert.equal(report.result.passed, 4)
  assert.equal(report.result.failed, 0)
  assert.deepEqual(report.result.cases.map((c: { kind: string }) => c.kind), ['success', 'success', 'tool_error', 'rpc_error'])
})

test('init refuses conflicts and symlinked instructions without changing user files', async t => {
  const dir = await fixture(t)
  const existing = join(dir, 'mcp-cases.json')
  await writeFile(existing, 'private')
  await run(dir, ['init'], 2)
  assert.deepEqual(await readdir(dir), ['mcp-cases.json'])
  await symlink(existing, join(dir, 'AGENTS.md'))
  await run(dir, ['agent-init'], 2)
  assert.equal(await readFile(existing, 'utf8'), 'private')
})

test('inspect, list and call go through the stdio client with validated JSON', async t => {
  const dir = await fixture(t)
  const args = ['--entry', entry]
  const { result } = await run(dir, [...args, 'inspect', '--protocol', 'legacy'])
  assert.equal(result.server.name, 'tabletop')
  assert.equal(result.transport, 'stdio')
  assert.equal(result.protocol, '2025-11-25')
  const list = await run(dir, ['list', 'tools', ...args, '--json'])
  assert.deepEqual(list.result.tools.map((tool: { name: string }) => tool.name), ['ping', 'add', 'roll', 'score'])
  assert.deepEqual(list.result.tools[1].inputSchema.required, ['a', 'b'])
  const call = await run(dir, [...args, 'call', 'score', '--args', '-'], 0, '{"player":"Ada"}')
  assert.deepEqual(call.result.structuredContent, { player: 'Ada', round: 3, points: 0 })
  const bad = await run(dir, [...args, 'call', 'add', '--args', '{"a":"invalid"}'], 2)
  assert.equal(bad.kind, 'schema_error')
})

test('snapshots ignore tool order and report added, removed and changed tools', async t => {
  const dir = await fixture(t)
  const args = ['--entry', entry]
  const baseline = await run(dir, [...args, 'snapshot'])
  const tools = baseline.result.tools.reverse()
  const file = join(dir, 'before.json')
  await writeFile(file, JSON.stringify(baseline))
  const same = await run(dir, [...args, 'diff', file])
  assert.deepEqual(same.result, { added: [], removed: [], changed: [] })
  tools.find((tool: { name: string }) => tool.name === 'add').inputSchema.properties.a.type = 'string'
  tools.find((tool: { name: string }) => tool.name === 'ping').name = 'oldPing'
  await writeFile(file, JSON.stringify(baseline))
  const changed = await run(dir, [...args, 'diff', file], 1)
  assert.equal(changed.kind, 'tools_changed')
  assert.deepEqual(changed.result, { added: ['ping'], removed: ['oldPing'], changed: ['add'] })
  tools.push(tools[0])
  await writeFile(file, JSON.stringify(baseline))
  await run(dir, [...args, 'diff', file], 2)
})

test('a failed case returns exit 1 and the failing case index', async t => {
  const dir = await fixture(t)
  await writeFile(join(dir, 'bad.json'), JSON.stringify([{
    method: 'tools/call', params: { name: 'ping' },
    expect: { equals: { '/result/content/0/text': 'wrong' } },
  }]))
  const report = await run(dir, ['cases', 'bad.json', '--entry', entry], 1)
  assert.equal(report.kind, 'assertion_failed')
  assert.equal(report.result.failed, 1)
  assert.equal(report.result.cases[0].index, 1)
})

test('supports default exports without mixing application logs into JSON', async t => {
  const dir = await fixture(t)
  await writeFile(join(dir, 'mcp.ts'), `
    import { defineMcp } from '@redbao/better-mcp'
    console.log('loading')
    export default defineMcp({
      name: 'default',
      tools: { ping: () => { console.log('running'); return 'pong' } },
    })
  `)
  const report = await run(dir, ['call', 'ping'])
  assert.equal(report.result.content[0].text, 'pong')
})

test('invalid commands, entries and setup errors fail closed with JSON diagnostics', async t => {
  const dir = await fixture(t)
  const missing = await run(dir, ['inspect'], 2)
  assert.match(missing.error.message, /--entry/)
  await writeFile(join(dir, 'mcp.ts'), 'throw Error("private startup detail")')
  for (const url of ['http://example.test', 'https://user:password@example.test', 'https://example.test/?key=abc']) {
    const rejected = await run(dir, ['inspect', '--url', url], 2)
    assert.equal(rejected.kind, 'input_error')
    assert.ok(!JSON.stringify(rejected).includes(url))
  }
  await run(dir, ['inspect', '--url', 'https://example.test', '--entry', entry], 2)
  await run(dir, ['inspect', '--entry', entry, '--entry', entry], 2)
  const load = await run(dir, ['inspect'], 2)
  assert.equal(load.kind, 'setup_error')
  assert.doesNotMatch(JSON.stringify(load), /private startup detail/)
  assert.match(load.error.message, /ESM/)
  await writeFile(join(dir, 'mcp.ts'), 'export const app = {}')
  const invalid = await run(dir, ['inspect'], 2)
  assert.match(invalid.error.message, /default export/)
})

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

test('new commands reject invalid flags and positional arguments with exit 2', async t => {
  const dir = await fixture(t)
  for (const args of [['doctor', 'other'], ['validate', '--protocol', 'modern'], ['explain'], ['export', 'all'],
    ['generate', 'other'], ['generate', 'cases', '--tool', ''], ['inspect', '--out', 'new.json']]) {
    await run(dir, args, 2)
  }
  assert.deepEqual(await readdir(dir), [])
})
