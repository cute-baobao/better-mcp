import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'

/** Resolve the full Fetch application from the installed tgz, including all lazy SDK code. */
export async function bundleEdge(cwd: string) {
  const source = readFileSync(new URL('./edge-worker.mjs', import.meta.url), 'utf8')
  const { metafile, outputFiles } = await build({
    stdin: { contents: source, sourcefile: 'worker.mjs', resolveDir: cwd },
    absWorkingDir: cwd, write: false, bundle: true, minify: true, metafile: true,
    platform: 'browser', conditions: ['workerd', 'worker', 'browser'], target: 'es2022', format: 'esm',
  })
  const modules = Object.keys(metafile.inputs).map(name =>
    name.endsWith('/worker.mjs') ? 'worker.mjs' : name).sort()
  assert.ok(modules.some(name => name.endsWith('better-mcp/dist/edge.js')))
  assert.ok(modules.some(name => name.endsWith('better-mcp/dist/sdk.js')))
  for (const [name, info] of Object.entries(metafile.inputs)) {
    assert.doesNotMatch(name, /better-mcp\/dist\/(?:index|server|node-http|http|cli\/|adapters\/)/)
    for (const item of info.imports) {
      assert.ok(!item.external && !item.path.startsWith('node:'), 'Node or unresolved import: ' + item.path)
    }
  }
  assert.ok(Object.values(metafile.outputs).every(o => !o.imports.length))
  assert.equal(outputFiles.length, 1)
  const file = outputFiles[0]!
  return {
    code: file.text,
    report: { modules, bytes: file.contents.byteLength, gzip: gzipSync(file.contents).byteLength },
  }
}
