import { pathToFileURL } from 'node:url'
import { DefinitionError, definitions } from '../definition.js'
import type { Inspection } from './diagnostics.js'

async function inspect(): Promise<Inspection> {
  try {
    const module = await import(pathToFileURL(process.argv[2]!).href)
    const info = definitions.get(module.mcp ?? module.default)
    if (!info) return { error: 'INVALID_EXPORT' }
    if (info.authenticated) return { authenticated: true }
    return { unannotated: [...info.registry.values()].filter(t => !t.metadata.annotations).map(t => t.name) }
  } catch (error) {
    if (error instanceof DefinitionError) return { error: error.code, tool: error.tool }
    if (error instanceof Error && 'code' in error && error.code === 'ERR_MODULE_NOT_FOUND') {
      return { error: 'MODULE_NOT_FOUND' }
    }
    return { error: 'IMPORT_FAILED' }
  }
}

// This child has no stdout/stderr. Only send structured diagnostics to the CLI.
const result = await inspect()
process.send!(result, () => process.exit(0))
