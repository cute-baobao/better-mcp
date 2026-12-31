import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'

type Entry = { types: string; default: string }
type Manifest = {
  name: string
  type: string
  engines: { node: string }
  bin: { 'better-mcp': string }
  exports: Record<string, Entry | string>
}

// Resolve re-exports from the installed declaration graph, including type-only entries.
export function publicApi(root: string) {
  const pkg: Manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  assert.equal(pkg.exports['./package.json'], './package.json')
  const entries = Object.entries(pkg.exports).filter((pair): pair is [string, Entry] =>
    typeof pair[1] !== 'string')
  assert.equal(entries.length + 1, Object.keys(pkg.exports).length)
  const paths = entries.map(([, entry]) => join(root, entry.types))
  const program = ts.createProgram(paths, {
    module: ts.ModuleKind.NodeNext, target: ts.ScriptTarget.ES2022, types: [], noLib: true,
  })
  const checker = program.getTypeChecker()
  const codes: string[] = []
  const surface = Object.fromEntries(entries.map(([name, entry]) => {
    const file = program.getSourceFile(join(root, entry.types))
    assert.ok(file, entry.types)
    const symbol = checker.getSymbolAtLocation(file)
    assert.ok(symbol, name)
    const values: string[] = []
    const types: string[] = []
    for (const item of checker.getExportsOfModule(symbol)) {
      const target = item.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(item) : item
      assert.ok(target.declarations?.length, item.name)
      const onlyType = item.declarations?.some(d => ts.isExportSpecifier(d) && (d.isTypeOnly || d.parent.parent.isTypeOnly))
      if (target.flags & ts.SymbolFlags.Value && !onlyType) values.push(item.name)
      if (target.flags & ts.SymbolFlags.Type) types.push(item.name)
      if (name === '.' && item.name === 'ToolErrorCode') {
        const code = checker.getDeclaredTypeOfSymbol(target)
        assert.ok(code.isUnion())
        for (const part of code.types) {
          assert.ok(part.isStringLiteral())
          codes.push(part.value)
        }
      }
    }
    return [name, { values: values.sort(), types: types.sort() }]
  }))
  const output = execFileSync(process.execPath, [join(root, pkg.bin['better-mcp']), '--help'], { encoding: 'utf8' })
  const help: { command: string; ok: boolean; kind: string; result: { commands: string[]; options: string[] } } = JSON.parse(output)
  assert.ok(help.ok && help.command === 'help' && help.kind === 'help')
  const { commands, options } = help.result
  return { name: pkg.name, format: pkg.type, node: pkg.engines.node, bin: pkg.bin,
    surface, toolErrorCodes: codes.sort(), commands, options }
}
