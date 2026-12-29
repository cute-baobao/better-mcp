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
  // Keep the fixture in this package scope for ESM self-references and Zod resolution.
  const dir = await mkdtemp(join(import.meta.dirname, 'agent project-'))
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
