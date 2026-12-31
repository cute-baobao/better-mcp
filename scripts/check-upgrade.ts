import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { middlewareExamples } from './middleware-examples.ts'
import { publicApi } from './public-api.ts'

const { values } = parseArgs({ options: {
  baseline: { type: 'string' }, previous: { type: 'string' }, archive: { type: 'string' }, report: { type: 'string' },
  'from-tags': { type: 'boolean' },
} })
const npm = process.env.npm_execpath
assert.ok(npm && values.archive && (values['from-tags']
  ? !values.baseline && !values.previous : values.baseline && values.previous),
  'Pass --archive <candidate.tgz> and either --from-tags or --baseline <0.0.4.tgz> --previous <0.0.9.tgz>')
const root = resolve(import.meta.dirname, '..')
const read = (path: string) => readFileSync(path, 'utf8')
const lock = JSON.parse(read(join(root, 'package-lock.json')))
const versions = ['0.0.4', '0.0.9', lock.version] as const
assert.match(versions[2], /^0\.1\.\d+$/)
const refs = [
  ['v0.0.4', '091f0c579cfb86d9780fa77c99275c9ea0fbe712'],
  ['v0.0.9', 'f5f5389b99c281d702adb84e6e03a59d0e2ef240'],
] as const
const hash = (path: string) => createHash('sha512').update(readFileSync(path)).digest('hex')
const source = (file: string) => execFileSync('git', ['show', refs[0][1] + ':examples/' + file], { cwd: root })
const temp = mkdtempSync(join(tmpdir(), 'better-mcp-upgrade-'))
const files = [values.baseline, values.previous, values.archive].map((path, i) =>
  path ? resolve(path) : join(temp, 'redbao-better-mcp-' + versions[i] + '.tgz'))
const archives: { version: string; sha512: string }[] = []

function buildHistorical() {
  for (const [tag, sha] of refs) {
    const commit = execFileSync('git', ['rev-parse', 'refs/tags/' + tag + '^{commit}'], { cwd: root, encoding: 'utf8' })
    assert.equal(commit.trim(), sha, 'Unexpected commit for ' + tag)
    execFileSync('git', ['merge-base', '--is-ancestor', sha, 'HEAD'], { cwd: root })
    const cwd = join(temp, tag)
    mkdirSync(cwd)
    const archive = join(temp, tag + '.tar')
    execFileSync('git', ['archive', '--format=tar', '--output', archive, sha], { cwd: root })
    execFileSync('tar', ['-xf', archive], { cwd })
    execFileSync(process.execPath, [npm!, 'ci', '--prefer-offline', '--no-audit', '--no-fund'], { cwd })
    execFileSync(process.execPath, [npm!, 'pack', '--ignore-scripts', '--silent', '--pack-destination', temp], { cwd })
  }
}

function project(name: string) {
  const cwd = join(temp, name)
  mkdirSync(cwd)
  const put = (file: string, data: string | Buffer) => {
    const path = join(cwd, file)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, data)
  }
  put('package.json', JSON.stringify({ private: true, type: 'module' }))
  const pkg = join(cwd, 'node_modules/@redbao/better-mcp')
  const node = (...args: string[]) => execFileSync(process.execPath, args, {
    cwd, encoding: 'utf8', timeout: 120_000,
    env: { ...process.env, MCP_LAB_BEARER: '', MCP_LAB_HEADERS: '' },
  })
  function install(index: number, ...deps: string[]) {
    const packages = deps.map(dep => dep + '@' + lock.packages['node_modules/' + dep].version)
    node(npm!, 'install', '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-offline',
      '--save-exact', files[index]!, ...packages)
    const installed = JSON.parse(read(join(pkg, 'package.json')))
    assert.equal(installed.name, '@redbao/better-mcp')
    assert.equal(installed.version, versions[index])
    const integrity = JSON.parse(read(join(cwd, 'package-lock.json'))).packages['node_modules/@redbao/better-mcp'].integrity
    assert.equal(integrity, 'sha512-' + Buffer.from(archives[index]!.sha512, 'hex').toString('base64'))
  }
  function check(...sources: string[]) {
    node(join(root, 'node_modules/typescript/bin/tsc'), '--noEmit', '--strict', '--noUncheckedIndexedAccess',
      '--exactOptionalPropertyTypes', '--target', 'ES2022', '--module', 'NodeNext', '--allowImportingTsExtensions',
      '--lib', 'ES2022,ES2024.Promise,DOM,DOM.Iterable,DOM.AsyncIterable',
      '--types', name === 'auth' ? 'node,bun-types/sqlite' : 'node', ...sources)
  }
  const command = join(pkg, 'dist/cli/index.js')
  const cli = (...args: string[]) => JSON.parse(node(command, ...args))
  function failure(status: 1 | 2, ...args: string[]) {
    const result = spawnSync(process.execPath, [command, ...args], {
      cwd, encoding: 'utf8', timeout: 30_000, env: { ...process.env, MCP_LAB_BEARER: '', MCP_LAB_HEADERS: '' },
    })
    assert.equal(result.status, status)
    const output = JSON.parse(result.stdout)
    assert.equal(output.ok, false)
    return output
  }
  return { cwd, pkg, put, install, check, cli, failure, node }
}

function distribution(pkg: string) {
  const dist = join(pkg, 'dist')
  return Object.fromEntries(readdirSync(dist, { recursive: true, encoding: 'utf8' })
    .filter(file => /\.(?:js|d\.ts)$/.test(file)).sort().map(file => [file, hash(join(dist, file))]))
}

function checkSurface() {
  const p = project('api')
  p.install(0)
  const invalid = () => {
    const error = p.failure(2, 'diff')
    assert.equal(typeof error.error.message, 'string')
    return { command: error.command, kind: error.kind, status: 2, keys: Object.keys(error).sort() }
  }
  const inputError = invalid()
  assert.equal(inputError.kind, 'input_error')
  const old = publicApi(p.pkg)
  const oldFiles = distribution(p.pkg)
  p.install(1)
  assert.deepEqual(invalid(), inputError)
  const previous = publicApi(p.pkg)
  const previousFiles = distribution(p.pkg)
  p.install(2)
  assert.deepEqual(invalid(), inputError)
  const api = publicApi(p.pkg)
  assert.deepEqual(api, JSON.parse(read(join(root, 'docs/api-0.1.json'))))
  const { surface, commands, toolErrorCodes, ...meta } = old
  const { surface: current, commands: now, toolErrorCodes: codes, ...other } = api
  assert.deepEqual(meta, other)
  assert.deepEqual(toolErrorCodes, [])
  assert.deepEqual(now.slice(0, commands.length), commands)
  for (const [key, entry] of Object.entries(surface)) {
    for (const kind of ['types', 'values'] as const) {
      for (const symbol of entry[kind]) assert.ok(current[key]?.[kind].includes(symbol), key + ' ' + symbol)
    }
    if (key !== '.') assert.deepEqual(entry, current[key])
  }
  assert.deepEqual(previous, api)
  const dist = distribution(p.pkg)
  const changed = Object.keys({ ...dist, ...previousFiles }).filter(key => dist[key] !== previousFiles[key])
  const declarations = Object.keys({ ...dist, ...oldFiles }).filter(key => key.endsWith('.d.ts'))
  const added = declarations.filter(key => !(key in oldFiles))
  const modified = declarations.filter(key => key in oldFiles && dist[key] !== oldFiles[key])
  assert.ok(declarations.every(key => key in dist))
  if (versions[2] === '0.1.0') assert.deepEqual(modified, ['index.d.ts'])
  if (versions[2] === '0.1.0') assert.deepEqual(changed, [], 'Review runtime or declaration changes since 0.0.9')
  return {
    inputError,
    baseline: { removed: [], declarations: { added, modified }, addedEntries: Object.keys(current).filter(key => !(key in surface)),
      addedValues: current['.']!.values.filter(value => !surface['.']!.values.includes(value)),
      addedTypes: current['.']!.types.filter(type => !surface['.']!.types.includes(type)),
      addedCommands: now.slice(commands.length), codes },
    previous: { comparedFiles: Object.keys(previousFiles).length, changed },
  }
}

function upgrade(name: 'local' | 'auth' | 'stdio') {
  const p = project(name)
  const fixtures = name === 'auth' ? ['auth/mcp.ts'] : ['mcp.ts', 'tools.ts']
  if (name === 'stdio') fixtures.push('stdio.ts', 'lab.json', 'mcp-cases.json')
  for (const file of fixtures) p.put('examples/' + file, source(file))
  const entry = name === 'stdio' ? 'examples/stdio.ts' : 'scripts/upgrade/' + name + '.ts'
  if (name !== 'stdio') p.put(entry, read(join(root, entry)))
  const extra = name === 'auth' ? ['better-auth', 'bun-types', 'hono'] : name === 'stdio' ? ['mcp-test-lab'] : []
  const probe = (index: number) => {
    p.install(index, ...(index === 0 ? ['zod', '@types/node', ...extra] : []))
    p.check(entry)
    assert.equal(p.cli('--version').result.version, versions[index])
    if (name !== 'stdio') return JSON.parse(p.node(entry))
    const args = ['--entry', 'examples/mcp.ts']
    const snapshot = p.cli(...args, 'snapshot')
    assert.ok(snapshot.ok && snapshot.command === 'snapshot' && snapshot.kind === 'success')
    if (index === 0) p.put('before.json', JSON.stringify(snapshot))
    const diff = p.cli(...args, 'diff', 'before.json')
    assert.deepEqual(diff.result, { added: [], removed: [], changed: [] })
    p.put('drift.json', JSON.stringify({ ...snapshot, result: { tools: snapshot.result.tools.slice(1) } }))
    const drift = p.failure(1, ...args, 'diff', 'drift.json')
    assert.equal(drift.kind, 'tools_changed')
    assert.deepEqual(drift.result, { added: ['ping'], removed: [], changed: [] })
    const lab = join(p.cwd, 'node_modules/mcp-test-lab')
    const bin = JSON.parse(read(join(lab, 'package.json'))).bin['mcp-test-lab']
    const report = JSON.parse(p.node(join(lab, bin), 'cases', 'examples/mcp-cases.json',
      '--config', 'examples/lab.json', '--stdio', 'tabletop', '--json'))
    assert.equal(report.result.passed, 5)
    assert.equal(report.result.failed, 0)
    return { tools: snapshot.result.tools, cases: report.result.passed, diff: diff.result, drift }
  }
  const before = probe(0)
  const after = probe(2)
  assert.deepEqual(after, before, 'Changed contract or behavior in ' + name)
  console.log(name, 'compiled and ran before and after replacement. Matching snapshots.')
  return { name, versions: [versions[0], versions[2]], snapshot: after }
}

function quickStart(language: 'en' | 'zh-CN') {
  const p = project(language)
  const readme = read(join(root, language === 'en' ? 'README.md' : 'README.zh-CN.md'))
  const [definition, startup] = [...readme.matchAll(/```ts\n([\s\S]*?)\n```/g)].map(match => match[1])
  assert.ok(definition && startup && startup.includes('await mcp.listen(3000)'))
  p.put('mcp.ts', definition)
  p.put('start.ts', startup.replace('await mcp.listen(3000)', 'await mcp.listen(0)') +
    '\nawait mcp.close()\nif (total !== 5) throw Error("add")\n')
  p.install(2, 'zod', '@types/node', 'mcp-test-lab')
  copyFileSync(join(p.pkg, 'examples/middleware.ts'), join(p.cwd, 'middleware.ts'))
  const plugins = middlewareExamples(language)
  for (const [name, code] of plugins) p.put(name, code)
  const migration = read(join(root, language === 'en' ? 'docs/upgrade.md' : 'docs/upgrade.zh-CN.md'))
  const example = migration.match(/```ts\n([\s\S]*?)\n```/)?.[1]
  assert.ok(example)
  p.put('migrate.ts', example)
  p.check('start.ts', 'middleware.ts', ...plugins.keys(), 'migrate.ts')
  assert.match(p.node('migrate.ts'), /saved: true, view: 'compact'/)
  const custom = JSON.parse(p.node('maintenance.ts'))
  assert.deepEqual(custom, { revision: 1, writes: 1, code: 'TOOL_REJECTED' })
  const mapped = JSON.parse(p.node('total.ts'))
  assert.deepEqual(mapped, { total: 42 })
  assert.deepEqual(JSON.parse(p.node('identity.ts')), { name: 'Ada', team: 'blue', language: 'zh' })
  assert.match(p.node('start.ts'), /^http:\/\/127\.0\.0\.1:\d+\/mcp\s*$/)
  assert.equal(p.cli('inspect').result.tools.length, 2)
  assert.equal(p.cli('call', 'add', '--args', '{"a":24,"b":18}').result.content[0].text, '42')
  p.put('before.json', JSON.stringify(p.cli('snapshot')))
  assert.deepEqual(p.cli('diff', 'before.json').result, { added: [], removed: [], changed: [] })
  const demo = JSON.parse(p.node('middleware.ts'))
  assert.equal(demo.first.count, 42)
  assert.equal(demo.second, 'TOOL_REJECTED')
  return { language, add: 5, lab: 42, secondCall: demo.second, custom, mapped }
}

try {
  if (values['from-tags']) buildHistorical()
  files.forEach((path, i) => archives.push({ version: versions[i], sha512: hash(path) }))
  const api = checkSurface()
  const projects = [upgrade('local'), upgrade('auth'), upgrade('stdio')]
  const quickStarts = [quickStart('en'), quickStart('zh-CN')]
  const report = { node: process.version, typescript: lock.packages['node_modules/typescript'].version,
    archives, api, projects, quickStarts }
  if (values.report) writeFileSync(values.report, JSON.stringify(report, null, 2) + '\n')
  console.log('Verified package surface, three in-place upgrades, both quick starts and middleware.')
} finally {
  rmSync(temp, { recursive: true, force: true })
}
