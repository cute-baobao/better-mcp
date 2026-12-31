import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { toHonoHandler } from '@redbao/better-mcp/hono'
import { Hono } from 'hono'
import { createExample } from '../../examples/auth/mcp.ts'

const { auth, mcp, editors, changes } = createExample()
const app = new Hono().all('/mcp', toHonoHandler(mcp))

async function request(cookie: string, status: number, write = false) {
  const response = await app.request('http://localhost:3000/mcp', {
    method: 'POST',
    headers: { accept: 'application/json, text/event-stream', 'content-type': 'application/json',
      ...(cookie && { cookie }) },
    body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: write ? 'tools/call' : 'tools/list',
      params: write ? { name: 'rename', arguments: { title: 'Draft' } } : {},
    }),
  })
  assert.equal(response.status, status)
  const text = await response.text()
  if (status !== 200) return
  const event = text.split('\n').find(line => line.startsWith('data: '))
  const message = JSON.parse(event?.slice(6) ?? text)
  assert.equal(message.id, 1)
  assert.ok(message.result && !message.result.isError)
  return message.result
}

try {
  const signup = await auth.api.signUpEmail({
    body: { name: 'Ada', email: 'ada@example.test', password: randomBytes(24).toString('hex') },
    asResponse: true,
  })
  assert.equal(signup.status, 200)
  const { user } = await signup.json()
  const cookie = signup.headers.getSetCookie().map(line => line.split(';')[0]).join('; ')
  assert.ok(cookie)
  await request('', 401, true)
  const reader = (await request(cookie, 200)).tools
  assert.deepEqual(reader.map((t: { name: string }) => t.name), ['profile'])
  await request(cookie, 403, true)
  assert.deepEqual(changes, [])
  editors.add(user.id)
  const editor = (await request(cookie, 200)).tools
  assert.deepEqual(editor.map((t: { name: string }) => t.name), ['profile', 'rename'])
  assert.deepEqual((await request(cookie, 200, true)).structuredContent, { title: 'Draft', by: 'Ada' })
  editors.clear()
  await request(cookie, 403, true)
  await auth.api.signOut({ headers: new Headers({ cookie }) })
  await request(cookie, 401, true)
  assert.deepEqual(changes, ['Draft'])
  console.log(JSON.stringify({ reader, editor, deniedWrites: 0, allowedWrites: changes.length }))
} finally {
  await mcp.close()
}
