import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { betterAuth as createAuth, type BetterAuthOptions } from 'better-auth'
import { defineMcp } from '@redbao/better-mcp'
import { betterAuth } from '@redbao/better-mcp/better-auth'
import { Hono } from 'hono'
import { toHonoHandler } from '@redbao/better-mcp/hono'
import { createExample } from '../examples/auth/mcp.ts'
import { lab } from './lab-client.ts'

type SignUp = Pick<ReturnType<typeof createExample>['auth']['api'], 'signUpEmail'>
async function signUp({ api }: { api: SignUp }, name: string, expectBearer = true) {
  const response = await api.signUpEmail({
    body: { name, email: name + '@example.test', password: randomBytes(24).toString('hex') },
    asResponse: true,
  })
  assert.equal(response.status, 200)
  const { user } = await response.json()
  const cookie = response.headers.getSetCookie().map(line => line.split(';')[0]).join('; ')
  const bearer = response.headers.get('set-auth-token')
  assert.ok(cookie)
  if (expectBearer) assert.ok(bearer)
  return { user, cookie, bearer }
}

for (const protocol of ['legacy', 'modern']) {
  test(`Test Lab checks Better Auth discovery and direct writes (${protocol})`, async t => {
    const { auth, mcp, editors, changes } = createExample()
    t.after(() => mcp.close())
    await mcp.listen(0)
    const reader = await signUp(auth, 'Reader')
    const editor = await signUp(auth, 'Editor')
    editors.add(editor.user.id)
    assert.ok(reader.bearer && editor.bearer)
    const inspect = (bearer: string) => lab(mcp.url, ['inspect'], { protocol, bearer })
    const missing = await inspect('')
    assert.equal(missing.kind, 'auth_error')
    assert.equal(missing.error.http, 401)
    const invalid = await inspect('invalid-test-token')
    assert.equal(invalid.error.http, 401)

    const [read, write] = await Promise.all([inspect(reader.bearer), inspect(editor.bearer)])
    assert.deepEqual(read.result.tools.map((tool: { name: string }) => tool.name), ['profile'])
    assert.deepEqual(write.result.tools.map((tool: { name: string }) => tool.name), ['profile', 'rename'])
    assert.deepEqual(read.result.tools[0], write.result.tools[0])
    const denied = await lab(mcp.url, ['cases', 'examples/auth/write.json'], { protocol, bearer: reader.bearer })
    assert.equal(denied.code, 1)
    assert.equal(denied.result.cases[0].http, 403)
    assert.equal(denied.result.cases[0].kind, 'auth_error')
    assert.deepEqual(changes, [])

    const suite = await lab(mcp.url, ['cases', 'examples/auth/mcp-cases.json'], {
      protocol, bearer: editor.bearer,
    })
    assert.equal(suite.result.passed, 2)
    assert.deepEqual(changes, ['Draft'])

    editors.delete(editor.user.id)
    assert.deepEqual((await inspect(editor.bearer)).result.tools.map((tool: { name: string }) => tool.name), ['profile'])
    await auth.api.signOut({ headers: new Headers({ cookie: editor.cookie }) })
    assert.equal((await inspect(editor.bearer)).error.http, 401)
  })
}

test('Hono accepts valid cookies and rejects revoked sessions even with a signed cookie cache', async t => {
  const { auth, mcp } = createExample()
  t.after(() => mcp.close())
  const ada = await signUp(auth, 'Ada')
  const app = new Hono().all('/mcp', toHonoHandler(mcp))
  const url = new URL('http://localhost:3000/mcp')
  const call = async (headers: HeadersInit) => {
    const client = new Client({ name: 'session-test', version: '1' })
    let status
    try {
      await client.connect(new StreamableHTTPClientTransport(url, {
        requestInit: { headers },
        fetch: async (url, init) => {
          const response = await app.request(new Request(url, init))
          status = response.status
          return response
        },
      }))
      return (await client.callTool({ name: 'profile' })).structuredContent
    } catch (error) {
      if (status === 401) return status
      throw error
    } finally {
      await client.close()
    }
  }
  const cookie = { cookie: ada.cookie }
  const profile = await call(cookie)
  assert.ok(profile && typeof profile === 'object' && 'name' in profile)
  assert.equal(profile.name, 'Ada')
  assert.equal(await call({ ...cookie, authorization: 'Bearer invalid' }), 401)
  await auth.api.signOut({ headers: new Headers(cookie) })
  assert.equal(await call(cookie), 401)
})

test('Better Auth accepts a verified stateless cookie without a database or bearer plugin', async t => {
  const settings: BetterAuthOptions = {
    baseURL: 'http://localhost:3000', secret: randomBytes(32).toString('hex'),
    emailAndPassword: { enabled: true }, telemetry: { enabled: false },
  }
  const { cookie, bearer } = await signUp(createAuth(settings), 'NoStore', false)
  assert.equal(bearer, null)
  // A fresh instance shares only the signing secret. No fallback session exists in its memory adapter.
  const mcp = defineMcp({
    name: 'stateless', auth: betterAuth(createAuth(settings)),
    tools: { profile: { execute: (_, ctx) => ({ name: ctx.user.name }) } },
  })
  t.after(() => mcp.close())
  const call = (cookie: string) => mcp.fetch(new Request('http://localhost:3000/mcp', {
    method: 'POST', headers: { cookie, accept: 'application/json, text/event-stream', 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'profile' } }),
  }))
  const accepted = await call(cookie)
  assert.equal(accepted.status, 200)
  assert.match(await accepted.text(), /"structuredContent":\{"name":"NoStore"\}/)
  for (const name of ['session_token', 'session_data']) {
    const invalid = cookie.replace(name + '=', name + '=invalid')
    assert.ok(invalid !== cookie)
    assert.equal((await call(invalid)).status, 401)
  }
})

test('Test Lab rejects an expired Better Auth session token', async t => {
  const { auth, mcp, db } = createExample()
  t.after(() => mcp.close())
  await mcp.listen(0)
  const expired = await signUp(auth, 'Expired')
  assert.ok(expired.bearer)
  const session = db.session.find(session => session.userId === expired.user.id)
  assert.ok(session)
  session.expiresAt = new Date(Date.now() - 60000)
  const result = await lab(mcp.url, ['inspect'], { bearer: expired.bearer })
  assert.equal(result.kind, 'auth_error')
  assert.equal(result.error.http, 401)
})
