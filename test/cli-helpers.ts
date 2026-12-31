import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { TestContext } from 'node:test'

const cli = resolve(import.meta.dirname, '../dist/cli/index.js')
export const entry = resolve(import.meta.dirname, '../examples/mcp.ts')

export async function fixture(t: TestContext) {
  // Keep ESM self-references in scope without adding transient files to the test TypeScript project.
  const dir = await mkdtemp(join(import.meta.dirname, '..', 'agent project-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

export async function run(cwd: string, args: string[], code = 0, stdin = '', credentials: Record<string, string> = {}) {
  const { status, stdout, stderr } = await new Promise<{ status: number | string | undefined; stdout: string; stderr: string }>(resolve => {
    const proc = execFile(process.execPath, [cli, ...args], {
      cwd, timeout: 10000, env: {
        ...process.env, TMPDIR: cwd, MCP_LAB_BEARER: '', MCP_LAB_HEADERS: '', ...credentials,
      },
    }, (error, stdout, stderr) => resolve({ status: error?.code ?? 0, stdout, stderr }))
    proc.stdin!.end(stdin)
  })
  for (const value of Object.values(credentials)) {
    assert.ok(!(stderr + stdout).includes(value), 'CLI output exposed credentials')
  }
  assert.equal(status, code, stderr + stdout)
  assert.equal(stdout.trim().split('\n').length, 1)
  const report = JSON.parse(stdout)
  assert.equal(report.ok, code === 0)
  assert.ok(!(await readdir(cwd)).some(file => file.startsWith('better-mcp-')))
  return report
}
