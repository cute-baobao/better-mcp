import { writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

// Test Lab reserves stdout for MCP and discards the child process's stderr.
// Return a fixed diagnostic without forwarding module errors or secrets.
const [entry, diagnostic] = process.argv.slice(2)
if (!entry || !diagnostic) throw new Error('Missing local MCP entry')
console.log = console.error
try {
  const module = await import(pathToFileURL(entry).href)
  const mcp = module.mcp ?? module.default
  if (typeof mcp?.stdio !== 'function') {
    await writeFile(diagnostic, 'Export a better-mcp server as "mcp" or the default export.')
    process.exitCode = 2
  } else {
    await mcp.stdio()
  }
} catch {
  await writeFile(diagnostic, 'Cannot start stdio. Check the ESM entry and startup code. For authenticated servers use --url.')
  process.exitCode = 2
}
