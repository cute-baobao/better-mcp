import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

test('the editor completes tool names, input fields and returned data', t => {
  const file = fileURLToPath(new URL('../editor.ts', import.meta.url))
  const source = `
    import { mcp } from './examples/mcp.ts'
    import { defineMcp, defineMiddleware } from '@redbao/better-mcp'
    const mapped = defineMcp({ name: 'mapped', middleware: [defineMiddleware({
      access: ['input', 'result'],
      async handle(ctx, next) { await next(); ctx./*visible*/ },
      mapResult(value) { return { total: Number(value) } }
    })], tools: { get: () => '42' } })
    mapped.call('get').then(data => data./*mapped*/)
    mcp.call('/*name*/')
    mcp.call('add', { /*input*/ })
    mcp.call('score', { player: 'Ada' }).then(score => score./*result*/)
  `
  const service = ts.createLanguageService({
    ...ts.sys,
    useCaseSensitiveFileNames: () => ts.sys.useCaseSensitiveFileNames,
    getCompilationSettings: () => ({
      strict: true,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.NodeNext,
      allowImportingTsExtensions: true,
      noEmit: true,
    }),
    getScriptFileNames: () => [file],
    getScriptVersion: () => '1',
    getDefaultLibFileName: ts.getDefaultLibFilePath,
    getScriptSnapshot(path) {
      const text = path === file ? source : ts.sys.readFile(path)
      return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text)
    },
  })
  t.after(() => service.dispose())
  function completions(marker: string) {
    const position = source.indexOf(`/*${marker}*/`)
    const info = service.getCompletionsAtPosition(file, position, {})
    return info?.entries.map(entry => entry.name).sort()
  }

  assert.deepEqual(completions('name'), ['add', 'ping', 'roll', 'score'])
  assert.deepEqual(completions('input'), ['a', 'b'])
  assert.deepEqual(completions('result'), ['player', 'points', 'round'])
  assert.deepEqual(completions('mapped'), ['total'])
  assert.deepEqual(completions('visible'), [
    'authenticated', 'input', 'invocationId', 'locals', 'result', 'scopes', 'signal', 'tool',
  ])
})
