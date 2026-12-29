import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { isBuiltin } from 'node:module'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'

/** Bundle the installed starter exactly as a Node application would. */
export async function checkBundle(cwd: string) {
  const { metafile: { outputs } } = await build({
    absWorkingDir: cwd,
    entryPoints: ['mcp.ts'],
    outdir: 'app',
    outExtension: { '.js': '.mjs' },
    platform: 'node',
    target: 'node22',
    bundle: true,
    splitting: true,
    minify: true,
    format: 'esm',
    metafile: true,
  })
  const initial = new Set<string>()
  function visit(path: string) {
    if (initial.has(path)) return
    initial.add(path)
    const chunk = outputs[path]
    assert.ok(chunk)
    for (const input of Object.keys(chunk.inputs)) {
      assert.ok(!input.includes('@modelcontextprotocol/server/'), `Unexpected eager SDK import: ${input}`)
    }
    for (const item of chunk.imports) {
      if (!item.external && item.kind !== 'dynamic-import') visit(item.path)
    }
  }
  visit('app/mcp.mjs')
  for (const output of Object.values(outputs)) {
    for (const item of output.imports) {
      if (item.external) assert.ok(isBuiltin(item.path), `External runtime dependency: ${item.path}`)
    }
  }
  const sizes = (files: string[]) => {
    const code = files.map(path => readFileSync(join(cwd, path)))
    const bytes = code.reduce((sum, data) => sum + data.length, 0)
    const gzip = code.reduce((sum, data) => sum + gzipSync(data).length, 0)
    return `${bytes} bytes (${gzip} gzip)`
  }
  console.log(`Starter loads ${sizes([...initial])} initially, ${sizes(Object.keys(outputs))} with all transports.`)
}
