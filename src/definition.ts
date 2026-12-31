import type { CompiledTool } from './tools.js'

// The local validator shares the installed library instance. Never expose
// the unfiltered registry on a public server object or HTTP discovery route.
export const definitions = new WeakMap<object, {
  authenticated: boolean
  registry: ReadonlyMap<string, CompiledTool>
}>()

export type DefinitionIssue = 'INVALID_TOOL_NAME' | 'INVALID_SCHEMA' | 'INVALID_TOOL' | 'AUTH_REQUIRED'

export class DefinitionError extends TypeError {
  readonly code: DefinitionIssue
  readonly tool: string

  constructor(code: DefinitionIssue, tool: string, message: string, cause?: unknown) {
    super(message, { cause })
    this.code = code
    this.tool = tool
  }
}

export function validName(name: string) {
  return /^[A-Za-z0-9_.-]{1,128}$/.test(name) && !(name in Object.prototype)
}
