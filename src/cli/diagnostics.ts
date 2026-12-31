import { fork } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { validName, type DefinitionIssue } from '../definition.js'
import { catalog } from './catalog.js'
import { CliError, labBin, runLab } from './lab.js'

const fixes = {
  TEST_LAB_MISSING: 'Install mcp-test-lab@^2.1.2 as a development dependency in this project.',
  ENTRY_NOT_FOUND: 'Choose an existing module with --entry <file> or create mcp.ts with init.',
  IMPORT_FAILED: 'Check the trusted ESM entry and its top-level initialization.',
  IMPORT_TIMEOUT: 'Remove long-running top-level startup or adjust --timeout in milliseconds.',
  MODULE_NOT_FOUND: 'Install the entry dependencies and check its import paths.',
  INVALID_EXPORT: 'Export mcp or a default server created by this installation of @redbao/better-mcp.',
  INVALID_TOOL_NAME: 'Use 1–128 ASCII letters, digits, dots, hyphens or underscores and avoid Object prototype names.',
  INVALID_SCHEMA: 'Use a Zod 4 field map or a JSON Schema compatible z.object().',
  INVALID_TOOL: 'Check the tool executor, annotations, limits, middleware and scopes.',
  AUTH_REQUIRED: 'Set auth on the server before declaring scopes.',
  AUTH_HTTP_ONLY: 'Use --url on an authorized test endpoint to inspect identity-specific tools.',
  ANNOTATIONS_MISSING: 'Consider accurate tool annotations. Continue to enforce authorization separately.',
  DISCOVERY_FAILED: 'Check transport, protocol and credentials on the authorized test endpoint.',
}
type Code = keyof typeof fixes
export type Inspection =
  | { error: DefinitionIssue | 'INVALID_EXPORT' | 'MODULE_NOT_FOUND' | 'IMPORT_FAILED' | 'IMPORT_TIMEOUT'; tool?: string }
  | { authenticated: true } | { unannotated: string[] }

async function inspect(entry: string, timeout: number): Promise<Inspection> {
  const env = { ...process.env }
  delete env.MCP_LAB_BEARER
  delete env.MCP_LAB_HEADERS
  const child = fork(new URL('./validate-entry.js', import.meta.url), [entry], {
    execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'], env, timeout, killSignal: 'SIGKILL',
  })
  return new Promise(resolve => {
    let report: Inspection | undefined
    child.once('message', (data: Inspection) => { report = data })
    child.once('error', () => resolve({ error: 'IMPORT_FAILED' }))
    child.once('close', (status, signal) => resolve(status === 0 && report
      ? report : { error: signal === 'SIGKILL' ? 'IMPORT_TIMEOUT' : 'IMPORT_FAILED' }))
  })
}

export async function diagnose(command: 'doctor' | 'validate', target: string | URL, options: string[], timeout?: string) {
  const ms = Number(timeout ?? 10000)
  if (!Number.isSafeInteger(ms) || ms < 1 || ms > 2147483647) throw new CliError('Use a positive --timeout in milliseconds.')
  const diagnostics: { code: Code; location: string; severity: 'error' | 'warning' | 'info'; fix: string }[] = []
  let exit = 0
  let importsEntry = false
  function add(code: Code, location: string, status: 0 | 1 | 2) {
    exit = Math.max(status, exit)
    const severity = status ? 'error' : code === 'AUTH_HTTP_ONLY' ? 'info' : 'warning'
    diagnostics.push({ code, location, severity, fix: fixes[code] })
  }
  const hint = (name: string) => {
    if (command === 'doctor') add('ANNOTATIONS_MISSING', 'tools.' + name + '.annotations', 0)
  }
  if (command === 'doctor' || target instanceof URL) {
    await labBin().catch(() => add('TEST_LAB_MISSING', 'package.json#devDependencies.mcp-test-lab', 2))
  }
  if (typeof target === 'string') {
    if (!(await stat(target).catch(() => undefined))?.isFile()) {
      add('ENTRY_NOT_FOUND', '--entry', 2)
    } else {
      importsEntry = true
      const inspection = await inspect(target, ms)
      if ('error' in inspection) {
        const { error, tool } = inspection
        const location = tool !== undefined ? 'tools.' + tool + (error === 'INVALID_SCHEMA' ? '.input' : '') : '--entry'
        add(error, location, tool !== undefined || error === 'INVALID_EXPORT' ? 1 : 2)
      } else if ('authenticated' in inspection) add('AUTH_HTTP_ONLY', 'auth', 0)
      else inspection.unannotated.forEach(hint)
    }
  } else if (exit === 0) {
    const { code, report } = await runLab(target, 'list', options, ['tools'])
    if (code !== 0) add('DISCOVERY_FAILED', '--url', code === 1 ? 1 : 2)
    else for (const [name, tool] of catalog(report)) {
      if (!validName(name)) add('INVALID_TOOL_NAME', 'tools.' + name, 1)
      if (tool.inputSchema.type !== 'object') add('INVALID_SCHEMA', 'tools.' + name + '.input', 1)
      if (!tool.annotations) hint(name)
    }
  }
  process.exitCode = exit
  return {
    command, ok: exit === 0, kind: exit === 0 ? 'success' : exit === 1 ? 'check_failed' : 'setup_error',
    result: { importsEntry, diagnostics },
  }
}
