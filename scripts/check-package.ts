import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { checkBundle } from './check-bundle.ts'
import { bundleEdge } from './edge-bundle.ts'
import { middlewareExamples } from './middleware-examples.ts'

const { values } = parseArgs({ options: { 'out-dir': { type: 'string' } } })
const root = resolve(import.meta.dirname, '..')
const cwd = mkdtempSync(join(tmpdir(), 'better-mcp-consumer-'))
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const npm = process.env.npm_execpath
assert.ok(npm, 'Use npm run test:package')
const node = (...args: string[]) => execFileSync(process.execPath, args, { cwd, encoding: 'utf8' })
const install = (...packages: string[]) => node(npm, 'install', '--prefer-offline', '--no-fund', '--no-audit',
  '--ignore-scripts', ...packages)
const cli = (...args: string[]) => JSON.parse(node(join('node_modules', manifest.name, manifest.bin['better-mcp']), ...args))

function verifyQuickStart() {
  const read = (lang: string) => readFileSync(join(root, 'docs', 'quick-start' + lang + '.md'), 'utf8')
  const blocks = (text: string) => [...text.matchAll(/^```\w+\n([\s\S]*?)^```/gm)].map(match => match[1]!)
  const en = read('')
  assert.deepEqual(blocks(en), blocks(read('.zh-CN')), 'The bilingual quick start examples must match')
  const [server, local] = [...en.matchAll(/^```ts\n([\s\S]*?)^```/gm)].map(match => match[1]!)
  const request = en.match(/-d '(\{.+\})'/)?.[1]
  assert.ok(server && local && request && server.includes('await mcp.listen(3000)'))
  // Use the published example against this tarball. Bind a free loopback port in CI.
  writeFileSync(join(cwd, 'server.ts'), `
    import assert from 'node:assert/strict'
    ${server.replace('await mcp.listen(3000)', 'await mcp.listen(0)')}
    try {
      const response = await fetch(mcp.url!, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: ${JSON.stringify(request)},
        signal: AbortSignal.timeout(5000),
      })
      assert.equal(response.status, 200)
      const event = (await response.text()).split('data: ')[1]
      assert.equal(JSON.parse(event).result.content[0].text, 'pong')
    } finally {
      await mcp.close()
    }
  `)
  assert.match(node('server.ts'), /^http:\/\/127\.0\.0\.1:\d+\/mcp\s*$/)
  writeFileSync(join(cwd, 'local.ts'), server.split('await mcp.listen(')[0] + local)
  assert.equal(node('local.ts').trim(), 'pong')
  console.log('Verified the English and Chinese quick start examples over HTTP and locally.')
}

function verifyMiddlewareExamples() {
  const examples = middlewareExamples('en')
  assert.deepEqual(examples, middlewareExamples('zh-CN'), 'The bilingual middleware examples must match')
  for (const [name, code] of examples) writeFileSync(join(cwd, name), code)
  function checkOutput(file: string, stdout: string, stderr = '') {
    const run = spawnSync(process.execPath, [file], { cwd, encoding: 'utf8', timeout: 15_000 })
    assert.equal(run.status, 0, file + ' ' + (run.error?.message ?? run.stderr))
    assert.equal(run.stdout.trim(), stdout, file + ' result')
    assert.equal(run.stderr.trim(), stderr, file + ' log')
  }
  checkOutput('log.ts', 'pong', 'before ping\nafter ping')
  checkOutput('greet.ts', 'Hello Ada', 'greet en Hello')
  checkOutput('total.ts', '{"total":42}', 'input 24 18\nresult 42')
  checkOutput('identity.ts', '{"name":"Ada","team":"blue","language":"zh"}')
  // Exercise the HTTP column of the walkthrough against the same tool, without a fixed port.
  const greet = examples.get('greet.ts')!
  const local = "console.log(await mcp.call('greet', { name: 'Ada' }))"
  assert.ok(greet.includes(local))
  writeFileSync(join(cwd, 'greet-http.ts'), greet.replace(local, `
    const response = await mcp.fetch(new Request('http://localhost/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-locale': 'zh' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'greet', arguments: { name: 'Ada' } } }),
    }))
    if (!response.ok) throw Error(String(response.status))
    const event = (await response.text()).split('data: ')[1]
    console.log(JSON.parse(event).result.content[0].text)
  `))
  checkOutput('greet-http.ts', '你好 Ada', 'greet zh 你好')
  checkOutput('maintenance.ts', '{"revision":1,"writes":1,"code":"TOOL_REJECTED"}')
  console.log('Verified both middleware guides, including parsed input, mapped output and authenticated HTTP.')
  return [...examples.keys()]
}

try {
  const packed = execFileSync(process.execPath, [npm, 'pack', '--json', '--pack-destination', cwd],
    { cwd: root, encoding: 'utf8' })
  const [pkg] = JSON.parse(packed)
  assert.equal(pkg.name, '@redbao/better-mcp')
  assert.equal(pkg.version, manifest.version)
  assert.equal(pkg.filename, `redbao-better-mcp-${manifest.version}.tgz`)
  const packedFiles: { path: string }[] = pkg.files
  const files = new Set(packedFiles.map(file => file.path))
  assert.equal(manifest.type, 'module')
  assert.ok(!packedFiles.some(file => /\.(cjs|cts)$/.test(file.path)))
  assert.ok(!packedFiles.some(file => file.path.startsWith('dist/bench/')))
  assert.ok(!packedFiles.some(file => file.path.endsWith('.d.js')))
  for (const [key, entry] of Object.entries<{ types: string; default: string; require?: string }>(manifest.exports)) {
    if (key === './package.json') continue
    assert.equal(entry.require, undefined)
    for (const path of [entry.types, entry.default]) assert.ok(files.has(path.slice(2)), path)
  }
  for (const path of [manifest.bin['better-mcp'], '.agents/skills/better-mcp/SKILL.md',
    'examples/auth/README.md', 'examples/auth/README.zh-CN.md', 'examples/auth/mcp.ts', 'examples/auth/oauth.ts',
    'examples/middleware.ts', 'examples/worker.ts', 'examples/starter/AGENTS.md', 'examples/starter/mcp.ts', 'examples/starter/mcp-cases.json']) {
    assert.ok(files.has(path), path)
  }
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ private: true, type: 'module' }))
  install(join(cwd, pkg.filename), 'zod@4')
  verifyQuickStart()
  const middlewareFiles = verifyMiddlewareExamples()
  for (const optional of [
    'h3', 'hono', 'express', 'fastify', 'koa', 'next', 'nuxt', 'mcp-test-lab',
    'better-auth', '@better-auth/mcp', 'jose', '@clerk/backend', '@auth/core', 'bun-types', 'esbuild', 'marked',
    'vitepress', 'vue',
  ]) {
    assert.equal(existsSync(join(cwd, 'node_modules', optional)), false, optional)
  }
  writeFileSync(join(cwd, 'consumer.ts'), `
    import { defineMcp } from '@redbao/better-mcp'
    import { apiKey } from '@redbao/better-mcp/auth'
    import { betterAuth } from '@redbao/better-mcp/better-auth'
    import { toHonoHandler } from '@redbao/better-mcp/hono'
    import { trace } from '@redbao/better-mcp/middleware'
    import { defineMcp as edge } from '@redbao/better-mcp/edge'
    const worker = edge({ name: 'worker', tools: { ping: () => 'pong' } })
    worker.fetch(new Request('https://example.test/mcp'))
    // @ts-expect-error no Node listener in edge definitions
    worker.listen(8080)
    import { clerk } from '@redbao/better-mcp/clerk'
    import { authJs } from '@redbao/better-mcp/auth-js'
    const server = defineMcp({
      name: 'protected', middleware: [trace()],
      http: { responseMode: 'json' },
      auth: apiKey(key => key ? { user: { id: 1 } } : null),
      tools: { profile: {
        annotations: { readOnlyHint: true }, timeout: 500, concurrency: 3, output: { maxBytes: 256 },
        execute: (_, ctx) => ctx.traceId + ctx.user.id.toFixed(),
      } },
    })
    toHonoHandler(server)
    // @ts-expect-error authentication requires HTTP
    server.call('profile')
  `)
  node(join(root, 'node_modules/typescript/bin/tsc'), '--noEmit', '--strict', '--target', 'ES2022',
    '--module', 'NodeNext', '--exactOptionalPropertyTypes', 'consumer.ts', ...middlewareFiles)
  node('--input-type=module', '--eval', `
    import assert from 'node:assert/strict'
    import { defineMcp } from '@redbao/better-mcp'
    import { apiKey } from '@redbao/better-mcp/auth'
    const mcp = defineMcp({ name: 'smoke', tools: {
      ping: () => 'pong',
      limit: { timeout: 500, concurrency: 3, output: { maxBytes: 1 }, execute: () => 'too big' },
    } })
    assert.equal(await mcp.call('ping'), 'pong')
    await assert.rejects(mcp.call('limit'), { name: 'ToolError', code: 'RESULT_TOO_LARGE' })
    await mcp.close()
    const { audit, trace, rateLimit } = await import('@redbao/better-mcp/middleware')
    const events = []
    const traced = defineMcp({ name: 'audit', middleware: [trace(), audit(e => events.push(e))], tools: {
      run: { middleware: [rateLimit({ limit: 1, windowMs: 60000 })], execute: (_, ctx) => ctx.traceId },
    } })
    assert.equal(await traced.call('run'), events[0].invocationId)
    await assert.rejects(traced.call('run'), { code: 'TOOL_REJECTED' })
    assert.deepEqual(events.map(event => event.outcome), ['completed', 'rejected'])
    await traced.close()
    const locked = defineMcp({ name: 'private', auth: apiKey(() => null), tools: {} })
    const missing = await locked.fetch(new Request('https://example.test/mcp', { method: 'POST' }))
    assert.equal(missing.status, 401)
    assert.equal(missing.headers.get('www-authenticate'), 'ApiKey')
    await locked.close()
    for (const adapter of ['hono', 'express', 'fastify', 'koa', 'next-js', 'node', 'better-auth', 'auth-js', 'clerk']) {
      await import('@redbao/better-mcp/' + adapter)
    }
  `)
  assert.equal(cli('init').ok, true)
  await checkBundle(cwd)
  const { report } = await bundleEdge(cwd)
  console.log('Edge fixture:', report.modules.length, 'modules,', report.bytes, 'bytes,', report.gzip, 'gzip, no external imports.')
  node('--input-type=module', '--eval', `
    import assert from 'node:assert/strict'
    import { mcp } from './app/mcp.mjs'
    assert.equal(await mcp.call('add', { a: 24, b: 18 }), 42)
    const request = new Request('https://example.test/mcp', {
      method: 'POST', headers: { accept: 'application/json, text/event-stream', 'content-type': 'application/json' },
    })
    const list = { jsonrpc: '2.0', id: 1, method: 'tools/list' }
    // A batch forces the dynamically imported transport to execute too.
    for (const payload of [list, [list]]) {
      const response = await mcp.fetchParsed(request, payload)
      assert.equal(response.status, 200)
      assert.ok((await response.text()).includes('"name":"add"'))
    }
    await mcp.close()
  `)
  assert.equal(JSON.parse(node(npm, 'exec', '--offline', '--no', '--', manifest.name, '--version')).result.version, manifest.version)
  assert.equal(cli('--version').result.version, manifest.version)
  assert.equal(cli('validate').result.importsEntry, true)
  assert.throws(() => cli('doctor'), error =>
    error instanceof Error && 'status' in error && error.status === 2 &&
    'stdout' in error && JSON.parse(String(error.stdout)).result.diagnostics[0].code === 'TEST_LAB_MISSING')
  assert.throws(() => cli('inspect'), error =>
    error instanceof Error && 'status' in error && error.status === 2 &&
    'stdout' in error && JSON.parse(String(error.stdout)).error.message.includes('mcp-test-lab'))
  install('--save-dev', 'mcp-test-lab@' + manifest.devDependencies['mcp-test-lab'])
  node(npm, 'ci', '--omit=dev', '--prefer-offline', '--no-fund', '--no-audit', '--ignore-scripts')
  for (const name of ['mcp-test-lab', '@modelcontextprotocol/client']) {
    assert.equal(existsSync(join(cwd, 'node_modules', name)), false, name + ' in production')
  }
  install('--save-dev', ...Object.keys(manifest.peerDependencies).map(name => name + '@' + manifest.devDependencies[name]))
  node('--input-type=module', '--eval', `
    import assert from 'node:assert/strict'
    import '@redbao/better-mcp/nuxt'
    import { jwt } from '@redbao/better-mcp/auth/jwt'
    import { betterAuth } from '@redbao/better-mcp/better-auth'
    import { betterAuthOAuth } from '@redbao/better-mcp/better-auth/oauth'
    import { betterAuth as createAuth } from 'better-auth'
    import { defineMcp } from '@redbao/better-mcp'
    import { randomBytes } from 'node:crypto'
    const auth = createAuth({
      baseURL: 'https://example.test', secret: randomBytes(32).toString('hex'), telemetry: { enabled: false },
    })
    const mcp = defineMcp({ name: 'smoke', auth: betterAuth(auth), tools: {} })
    const missing = await mcp.fetch(new Request('https://example.test/mcp', { method: 'POST' }))
    assert.equal(missing.status, 401)
    await mcp.close()
    assert.equal(typeof jwt, 'function')
    assert.equal(typeof betterAuthOAuth, 'function')
  `)
  assert.equal(cli('inspect').result.server.name, 'calculator')
  assert.equal(cli('cases').result.passed, 4)
  assert.equal(cli('call', 'add', '--args', '{"a":24,"b":18}').result.content[0].text, '42')
  assert.equal(cli('doctor').ok, true)
  const before = cli('export')
  assert.deepEqual(before.result.tools, cli('inspect').result.tools)
  assert.deepEqual(cli('explain', 'add').result.tool, before.result.tools.find((t: { name: string }) => t.name === 'add'))
  const draft = cli('generate', 'cases', '--tool', 'add', '--out', 'draft.json').result
  assert.deepEqual(draft.manual, [])
  const reviewed = JSON.parse(readFileSync(join(cwd, 'draft.json'), 'utf8'))
  assert.deepEqual(reviewed[0].params, { name: 'add', arguments: { a: 1, b: 1 } })
  assert.deepEqual(reviewed.map((c: { expect: { kind: string } }) => c.expect.kind),
    ['success', 'tool_error', 'tool_error', 'rpc_error'])
  reviewed[0].expect.equals = { '/result/content/0/text': '2' }
  writeFileSync(join(cwd, 'reviewed.json'), JSON.stringify(reviewed))
  assert.equal(cli('cases', 'reviewed.json').result.passed, 4)
  writeFileSync(join(cwd, 'before.json'), JSON.stringify(before))
  assert.equal(cli('diff', 'before.json').ok, true)
  const definition = join(cwd, 'mcp.ts')
  writeFileSync(definition, readFileSync(definition, 'utf8').replace('ping:', 'pingNext:'))
  assert.throws(() => cli('diff', 'before.json'), error => {
    if (!(error instanceof Error && 'status' in error && error.status === 1 && 'stdout' in error)) return false
    assert.deepEqual(JSON.parse(String(error.stdout)).result, { added: ['pingNext'], removed: ['ping'], changed: [] })
    return true
  })
  console.log('Verified doctor, validation, export, explanation, 4 reviewed Test Lab drafts and contract changes.')
  if (values['out-dir']) {
    const dir = resolve(values['out-dir'])
    mkdirSync(dir, { recursive: true })
    copyFileSync(join(cwd, pkg.filename), join(dir, pkg.filename))
  }
  console.log(`Verified ${pkg.filename} (${pkg.size} bytes, ${pkg.unpackedSize} unpacked), ESM exports, optional peers and CLI.`)
} finally {
  rmSync(cwd, { recursive: true, force: true })
}
