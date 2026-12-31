import { readFile } from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'
import { CliError } from './lab.js'

export type Tool = {
  name: string
  inputSchema: Record<string, unknown>
  description?: string
  annotations?: Record<string, unknown>
  outputSchema?: Record<string, unknown>
}
const invalid = 'Expected a successful better-mcp snapshot with unique tools.'

export function catalog(report: { ok?: boolean; result?: { tools?: Tool[] } }) {
  const tools = report?.result?.tools
  if (report?.ok !== true || !Array.isArray(tools)) throw new CliError(invalid)
  const byName = new Map<string, Tool>()
  for (const tool of tools) {
    if (typeof tool?.name !== 'string' || !tool.name || byName.has(tool.name) ||
        !tool.inputSchema || typeof tool.inputSchema !== 'object' || Array.isArray(tool.inputSchema)) {
      throw new CliError(invalid)
    }
    byName.set(tool.name, tool)
  }
  return byName
}

export async function readSnapshot(file: string) {
  const json = await readFile(file, 'utf8').catch(() => {
    throw new CliError('Cannot read the tool snapshot.')
  })
  try {
    return catalog(JSON.parse(json))
  } catch {
    throw new CliError(invalid)
  }
}

export function compare(before: Map<string, Tool>, report: Parameters<typeof catalog>[0]) {
  const after = catalog(report)
  const added = [...after.keys()].filter(key => !before.has(key)).sort()
  const removed = [...before.keys()].filter(key => !after.has(key)).sort()
  const changed = [...before.keys()].filter(key =>
    after.has(key) && !isDeepStrictEqual(before.get(key), after.get(key))).sort()
  return { added, removed, changed }
}
