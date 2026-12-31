import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { text } from 'node:stream/consumers'
import { fileURLToPath, pathToFileURL } from 'node:url'

export class CliError extends Error {
  constructor(message: string, readonly kind: 'input_error' | 'setup_error' = 'input_error') {
    super(message)
  }
}

export async function labBin() {
  try {
    const project = createRequire(join(process.cwd(), 'package.json'))
    const manifest = pathToFileURL(project.resolve('mcp-test-lab/package.json'))
    const pkg = JSON.parse(await readFile(manifest, 'utf8'))
    if (typeof pkg.bin?.['mcp-test-lab'] === 'string') {
      const path = fileURLToPath(new URL(pkg.bin['mcp-test-lab'], manifest))
      if ((await stat(path)).isFile()) return path
    }
  } catch {
    // Test Lab is a development dependency of the calling project.
  }
  throw new CliError('Install MCP Test Lab in this project with npm install -D mcp-test-lab@^2.1.2', 'setup_error')
}

export async function runLab(entry: string | URL, command: string, options: string[], params: string[]) {
  async function run(transport: string[], diagnostic?: string) {
    const bin = await labBin()
    const env = { ...process.env }
    if (diagnostic) {
      delete env.MCP_LAB_BEARER
      delete env.MCP_LAB_HEADERS
    }
    const child = spawn(process.execPath, [
      bin, command, ...options, ...transport, '--json', '--', ...params,
    ], { stdio: ['inherit', 'pipe', 'inherit'], env })
    const [[code], stdout] = await Promise.all([once(child, 'close'), text(child.stdout)])
    const message = diagnostic && await readFile(diagnostic, 'utf8').catch(() => undefined)
    if (message) throw new CliError(message, 'setup_error')
    if (code !== 0 && code !== 1 && code !== 2) {
      throw new CliError('MCP Test Lab was interrupted.', 'setup_error')
    }
    return { code, report: JSON.parse(stdout) }
  }

  if (entry instanceof URL) return run(['--url', entry.href])
  if (!(await stat(entry).catch(() => null))?.isFile()) {
    throw new CliError('Cannot find the MCP definition. Pass --entry <file> or create mcp.ts with init.')
  }

  const dir = await mkdtemp(join(tmpdir(), 'better-mcp-'))
  try {
    const config = join(dir, 'servers.json')
    const diagnostic = join(dir, 'diagnostic')
    const profile = {
      cwd: process.cwd(),
      command: process.execPath,
      args: [fileURLToPath(new URL('./stdio.js', import.meta.url)), entry, diagnostic],
    }
    await writeFile(config, JSON.stringify({ mcpServers: { local: profile } }), { mode: 0o600 })
    return await run(['--stdio', 'local', '--config', config], diagnostic)
  } finally {
    await rm(dir, { force: true, recursive: true })
  }
}
