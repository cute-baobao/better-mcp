#!/usr/bin/env node
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { publicAuthUrl } from '../auth/url.js'
import { compare, readSnapshot } from './catalog.js'
import { init } from './init.js'
import { CliError, runLab } from './lab.js'

const help = {
  commands: [
    'init', 'agent-init', 'inspect', 'list tools', 'call <name> [--args JSON|-]',
    'cases [file.json]', 'snapshot', 'diff <snapshot.json>',
  ],
  options: ['--entry <file> | --url <endpoint>', '--protocol auto|legacy|modern', '--timeout <ms>', '--json', '--version'],
  output: 'One JSON document. Exit 0 for success, 1 for a failed check or diff, 2 for invalid input or setup.',
  entry: 'Import a trusted ESM definition exporting mcp or default. Local checks use MCP Test Lab over stdio.',
  url: 'Use an authorized HTTP endpoint. Supply credentials through MCP_LAB_BEARER or MCP_LAB_HEADERS.',
}

let command: string | undefined

async function main() {
  const { values, positionals, tokens } = parseArgs({
    allowPositionals: true,
    tokens: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
      entry: { type: 'string' },
      url: { type: 'string' },
      args: { type: 'string' },
      protocol: { type: 'string' },
      timeout: { type: 'string' },
      json: { type: 'boolean' },
    },
  })
  command = positionals.shift()
  if (values.version) {
    const { version } = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'))
    return { command: 'version', ok: true, kind: 'success', result: { version } }
  }
  if (values.help || !command) return { command: 'help', ok: true, kind: 'help', result: help }

  const flags = tokens.filter(token => token.kind === 'option').map(token => token.name)
  if (new Set(flags).size !== flags.length) throw new CliError('Specify each option once.')
  if (command === 'init' || command === 'agent-init') {
    if (positionals.length || flags.some(flag => flag !== 'json')) {
      throw new CliError(`${command} operates on the current directory and takes no arguments.`)
    }
    return { command, ok: true, kind: 'success', result: await init(command === 'init') }
  }
  if (values.args !== undefined && command !== 'call') throw new CliError('Use --args with call.')
  if (values.entry !== undefined && values.url !== undefined) throw new CliError('Choose either --entry or --url.')
  const entry = resolve(values.entry ?? 'mcp.ts')
  let url: URL | undefined
  if (values.url !== undefined) {
    try {
      url = publicAuthUrl(values.url)
      if (values.url.includes('?')) throw new TypeError()
    } catch {
      throw new CliError('Use HTTPS or local HTTP without credentials, query or fragment in --url.')
    }
  }
  const options: string[] = []
  for (const key of ['protocol', 'timeout', 'args'] as const) {
    if (values[key] !== undefined) options.push(`--${key}=${values[key]}`)
  }

  let baseline
  let target = command
  const [arg] = positionals
  if (positionals.length > 1) throw new CliError('Too many arguments. Use --help for usage.')
  switch (command) {
    case 'diff':
      if (!arg) throw new CliError('Pass a snapshot file to diff.')
      baseline = await readSnapshot(arg)
      target = 'list'
      positionals[0] = 'tools'
      break
    case 'snapshot':
      if (arg !== undefined) throw new CliError('Redirect snapshot output to a file with > tools.json.')
      target = 'list'
      positionals.push('tools')
      break
    case 'list':
      if (arg !== 'tools') throw new CliError('Use list tools to discover tools.')
      break
    case 'cases':
      if (arg === undefined) positionals.push(url ? 'mcp-cases.json' : join(dirname(entry), 'mcp-cases.json'))
      break
    case 'call':
      if (!arg) throw new CliError('Specify the name of the tool to call.')
      break
    case 'inspect':
      if (arg !== undefined) throw new CliError('Use --entry <file> to choose a definition.')
      break
    default:
      throw new CliError('Unknown command. Use --help for usage.')
  }

  const { code, report } = await runLab(url ?? entry, target, options, positionals)
  if (code === 0 && baseline) {
    const result = compare(baseline, report)
    const ok = Object.values(result).every(items => items.length === 0)
    process.exitCode = ok ? 0 : 1
    return { command, ok, kind: ok ? 'success' : 'tools_changed', result }
  }
  process.exitCode = code
  return { ...report, command }
}

try {
  console.log(JSON.stringify(await main()))
} catch (error) {
  process.exitCode = 2
  const problem = error instanceof CliError ? error : error instanceof TypeError
    ? new CliError('Invalid arguments. Use --help for usage.')
    : new CliError('Check local files, permissions and dependencies.', 'setup_error')
  console.log(JSON.stringify({
    command: command ?? null, ok: false, kind: problem.kind, error: { message: problem.message },
  }))
}
