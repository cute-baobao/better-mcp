import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const manifest = new URL(import.meta.resolve('mcp-test-lab/package.json'))
const { bin } = JSON.parse(await readFile(manifest, 'utf8'))
const executable = fileURLToPath(new URL(bin['mcp-test-lab'], manifest))

/** Exercise a loopback fixture through the installed Test Lab CLI. Never log credentials. */
export async function lab(url: string | URL | undefined, args: string[], {
  bearer = '', headers, protocol = 'modern',
}: { bearer?: string; headers?: Record<string, string>; protocol?: string } = {}) {
  assert.ok(url)
  assert.equal(new URL(url).hostname, '127.0.0.1')
  const env = {
    ...process.env,
    MCP_LAB_BEARER: bearer,
    MCP_LAB_HEADERS: headers ? JSON.stringify(headers) : '',
  }
  const { code, stdout } = await new Promise<{ code: number | string; stdout: string }>(resolve => {
    execFile(process.execPath, [
      executable, ...args, '--url', String(url), '--protocol', protocol, '--json', '--timeout', '5000',
    ], { env, timeout: 10000 }, (error, stdout) => resolve({ code: error?.code ?? 0, stdout }))
  })
  for (const value of [bearer, ...Object.values(headers ?? {})]) {
    if (value) assert.ok(!stdout.includes(value), 'credential exposed in CLI output')
  }
  assert.ok(typeof code === 'number' && [0, 1, 2].includes(code))
  const report = JSON.parse(stdout)
  assert.equal(report.ok, code === 0)
  return { ...report, code }
}
