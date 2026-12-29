import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { SignJWT } from 'jose'
import { z } from 'zod'
import { defineMcp, defineTool, type McpHttpHandler, type ToolAnnotations } from '@redbao/better-mcp'
import { apiKey, bearer, defineAuth } from '@redbao/better-mcp/auth'
import { jwt } from '@redbao/better-mcp/auth/jwt'
import { authJs } from '@redbao/better-mcp/auth-js'
import { betterAuthOAuth } from '@redbao/better-mcp/better-auth/oauth'
import { clerk } from '@redbao/better-mcp/clerk'
import { lab } from './lab-client.ts'

const resource = 'https://example.test/mcp'
const metadata = 'https://example.test/.well-known/oauth-protected-resource/mcp'
const token = (value: string) => ({ authorization: 'Bearer ' + value })

function post(mcp: McpHttpHandler, headers: Record<string, string> = {}, name?: string, args = {}, url = resource) {
  return mcp.fetch(new Request(url, {
    method: 'POST',
    headers: { accept: 'application/json, text/event-stream', 'content-type': 'application/json', ...headers },
    body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: name ? 'tools/call' : 'tools/list',
      params: name ? { name, arguments: args } : {},
    }),
  }))
}

async function result(response: Response) {
  assert.equal(response.status, 200)
  assert.match(response.headers.get('cache-control') ?? '', /no-store/)
  const text = await response.text()
  const event = text.split('\n').find(line => line.startsWith('data: '))
  const message = JSON.parse(event?.slice(6) ?? text)
  assert.ok(message.result)
  return message.result
}

test('auth configuration and malformed scope declarations fail at registration', () => {
  const auth = defineAuth(() => null)
  const scoped = (scopes: string[]) => ({ read: defineTool({ scopes, execute: () => 1 }) })
  // @ts-expect-error Scopes require authentication.
  assert.throws(() => defineMcp({ name: 'private', tools: scoped(['read']) }), /no auth/)
  // @ts-expect-error An auth plugin must implement authorize.
  assert.throws(() => defineMcp({ name: 'test', auth: {}, tools: {} }), /Invalid auth/)
  for (const scopes of ['not-an-array', [''], ['a b'], ['a"b'], ['a\nb'], [true], [null]]) {
    // @ts-expect-error A JS tool can supply non-string scopes.
    assert.throws(() => defineMcp({ name: 'test', auth, tools: scoped(scopes) }), /scope/)
    // @ts-expect-error Provider scopes must be strings too.
    assert.throws(() => defineAuth(() => null, { requiredScopes: scopes }), /scope/)
  }
  const provider = {
    options: {},
    get $context(): never { return assert.fail('Invalid resource URLs must fail before provider access') },
  }
  for (const url of ['relative', 'http://example.test/mcp', 'https://example.test/#fragment', 'https://user@example.test/']) {
    assert.throws(() => defineAuth(() => null, { resourceMetadataUrl: url }), TypeError)
    assert.throws(() => betterAuthOAuth(provider, { resource: url }), TypeError)
  }
  assert.throws(() => betterAuthOAuth(provider, { resource: resource + '?id=abc' }), /query/)
  assert.throws(() => apiKey(() => null, { header: 'X My Key' }), /header/)
  // @ts-expect-error An empty authorized party list is invalid.
  assert.throws(() => clerk({ authenticateRequest: async () => assert.fail() }, { authorizedParties: [] }), /origins/)
})

test('provider errors, invalid identities and missing credentials fail closed before discovery', async t => {
  let checks = 0
  // @ts-expect-error Exercise malformed identities returned by an untyped provider.
  const auth = defineAuth(request => {
    checks++
    const scenario = request.headers.get('x-scenario')
    if (scenario === 'throw') throw new Error('provider-internal-details')
    if (scenario === 'invalid') return { user: null }
    if (scenario === 'expired') return { user: { id: 'alice' }, expiresAt: new Date(0) }
    if (scenario === 'bad-time') return { user: {}, expiresAt: new Date(NaN) }
    if (scenario === 'bad-scope') return { user: {}, scopes: ['has a space'] }
    if (scenario === 'no-grants') return { user: {} }
    if (scenario === 'ok') return { user: {}, scopes: ['base'] }
    return null
  }, { requiredScopes: ['base'], resourceMetadataUrl: metadata })
  const mcp = defineMcp({ name: 'private', auth, tools: {} })
  t.after(() => mcp.close())
  assert.equal((await post(mcp, { origin: 'https://elsewhere.test' })).status, 403)
  assert.equal((await mcp.fetch(new Request(resource))).status, 405)
  // @ts-expect-error Authenticated servers cannot use stdio.
  await assert.rejects(mcp.stdio(), /HTTP/)
  // @ts-expect-error Authenticated servers cannot be called locally.
  await assert.rejects(mcp.call('read'), /HTTP/)
  assert.equal(checks, 0)
  for (const scenario of ['missing', 'invalid', 'expired', 'bad-time', 'no-grants']) {
    const response = await post(mcp, { 'x-scenario': scenario })
    assert.equal(response.status, scenario === 'no-grants' ? 403 : 401)
    assert.ok(response.headers.get('www-authenticate')?.includes(metadata))
    assert.match(response.headers.get('cache-control') ?? '', /no-store/)
  }
  for (const scenario of ['throw', 'bad-scope']) {
    const failure = await post(mcp, { 'x-scenario': scenario })
    assert.equal(failure.status, 500)
    assert.deepEqual(await failure.json(), { error: 'server_error' })
  }
  assert.deepEqual((await result(await post(mcp, { 'x-scenario': 'ok' }))).tools, [])
})

for (const responseMode of ['auto', 'json'] as const) {
  test(`scoped discovery exposes only authorized annotations (${responseMode})`, async t => {
    const mcp = defineMcp({
      name: 'annotated', http: { responseMode },
      auth: bearer(value => ({ user: { id: value }, scopes: [value] })),
      tools: {
        read: defineTool({ annotations: { readOnlyHint: true }, execute: () => 1 }),
        write: { scopes: ['write'], annotations: { title: 'Private' }, execute: () => 2 },
      },
    })
    t.after(() => mcp.close())
    const headers = { ...token('read'), ...(responseMode === 'json' && { accept: 'application/json' }) }
    const { tools } = await result(await post(mcp, headers))
    assert.deepEqual(tools.map((t: { name: string; annotations: ToolAnnotations }) => [t.name, t.annotations]), [['read', { readOnlyHint: true }]])
    assert.equal((await post(mcp, headers, 'write')).status, 403)
    const all = await result(await post(mcp, token('write')))
    assert.deepEqual(all.tools.find((t: { name: string }) => t.name === 'write').annotations, { title: 'Private' })
  })
}

test('legacy JSON batches preserve HTTP authentication and scope challenges', async t => {
  const server = defineMcp({
    name: 'private-batch', http: { responseMode: 'json' },
    auth: bearer(id => ({ user: { id }, scopes: [id] })),
    tools: { write: { scopes: ['write'], execute: () => 'ok' } },
  })
  t.after(() => server.close())
  const send = (headers: Record<string, string>) => server.fetch(new Request(resource, {
    method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json', ...headers },
    body: JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'write' } }]),
  }))
  for (const [headers, status] of [[{}, 401], [token('read'), 403]] as const) {
    const denied = await send(headers)
    assert.equal(denied.status, status)
    assert.match(denied.headers.get('www-authenticate') ?? '', /^Bearer/)
    assert.equal(Array.isArray(await denied.json()), false)
  }
  const allowed = await send(token('write'))
  assert.equal(allowed.status, 200)
  assert.match(allowed.headers.get('cache-control') ?? '', /no-store/)
  assert.partialDeepStrictEqual(await allowed.json(), [{ id: 1, result: { content: [{ text: 'ok' }] } }])
})

test('scopes filter tools and reject direct calls before input transforms, context and execution', async t => {
  const effects: string[] = []
  const auth = bearer(value => ({ user: { id: value }, scopes: ['base', value] }), {
    requiredScopes: ['base'], resourceMetadataUrl: metadata,
  })
  const mcp = defineMcp({
    name: 'filtered', auth,
    context: () => { effects.push('context'); return {} },
    tools: {
      rename: {
        description: 'Rename a note', scopes: ['write', 'write'],
        input: { name: z.string().transform(name => { effects.push('parsed'); return name }) },
        execute: ({ name }) => { effects.push('ran'); return name },
      },
    },
  })
  t.after(() => mcp.close())
  const list = await result(await post(mcp, token('read')))
  assert.deepEqual(list.tools, [])
  for (const args of [{}, { name: 'Secret' }]) {
    const rejected = await post(mcp, token('read'), 'rename', args)
    assert.equal(rejected.status, 403)
    const challenge = rejected.headers.get('www-authenticate')
    assert.ok(challenge)
    assert.ok(challenge.includes(metadata))
    assert.match(challenge, /scope="write base"/)
  }
  assert.deepEqual(effects, [])
  const granted = await result(await post(mcp, token('write'), 'rename', { name: 'New' }))
  assert.equal(granted.content[0].text, 'New')
  assert.deepEqual(effects, ['parsed', 'context', 'ran'])
})

test('concurrent bearer identities are isolated and cannot be overwritten by context', async t => {
  const verified: string[] = []
  const auth = bearer(async id => {
    verified.push(id)
    await setImmediate()
    return { user: { id }, scopes: [id, id] }
  })
  const mcp = defineMcp({
    name: 'concurrent', auth,
    context: async ctx => {
      await setImmediate()
      return { user: { id: 'forged' }, request: null, scopes: ['admin'], owner: ctx.user.id }
    },
    tools: {
      profile: {
        execute: (_, ctx) => ({
          id: ctx.user.id, owner: ctx.owner, url: ctx.request.url,
          scopes: ctx.scopes, frozen: Object.isFrozen(ctx.scopes),
        }),
      },
    },
  })
  t.after(() => mcp.close())
  for (const authorization of ['Basic ABC', 'Bearer', 'Bearer a b', 'Bearer a, Bearer b']) {
    const res = await post(mcp, { authorization }, 'profile', {}, resource + '?access_token=ignored')
    assert.equal(res.status, 401)
  }
  assert.deepEqual(verified, [])
  await Promise.all(Array.from({ length: 12 }, async (_, i) => {
    const id = 'user-' + i
    const payload = await result(await post(mcp, token(id), 'profile'))
    assert.deepEqual(payload.structuredContent, { id, owner: id, url: resource, scopes: [id], frozen: true })
  }))
  assert.equal(verified.length, 12)
})

test('Test Lab uses a custom API key header and never grants a missing scope', async t => {
  const key = randomBytes(32).toString('hex')
  let checks = 0
  const auth = apiKey(candidate => {
    checks++
    return key === candidate ? { user: { id: 'reader' }, scopes: ['view'] } : null
  }, { header: 'x-project-key', requiredScopes: ['view'] })
  const mcp = defineMcp({
    name: 'custom-header', auth,
    tools: {
      profile: { execute: (_, ctx) => ctx.user },
      rename: { scopes: ['edit'], execute: () => assert.fail('forbidden') },
    },
  })
  t.after(() => mcp.close())
  for (const headers of [{}, { 'x-api-key': key }, { 'x-project-key': key + ', ' + key }]) {
    const rejected = await post(mcp, headers, 'profile', {}, resource + '?key=ignored')
    assert.equal(rejected.status, 401)
    assert.equal(rejected.headers.get('www-authenticate'), 'ApiKey')
  }
  assert.equal(checks, 0)
  const headers = { 'x-project-key': key }
  assert.equal((await post(mcp, headers, 'rename')).status, 403)
  await mcp.listen(0)
  const profile = await lab(mcp.url, ['call', 'profile'], { headers })
  assert.deepEqual(profile.result.structuredContent, { id: 'reader' })
  const denied = await lab(mcp.url, ['cases', 'examples/auth/write.json'], { headers })
  assert.equal(denied.result.cases[0].http, 403)
})

test('JWT access tokens require a valid signature, subject, expiry, type, issuer, audience and scopes', async t => {
  const key = randomBytes(64)
  const issuer = 'https://issuer.example.test'
  const options = { key, issuer, audience: resource, algorithms: ['HS256'] as const, requiredScopes: ['read'] }
  // @ts-expect-error The algorithm allowlist cannot be empty.
  assert.throws(() => jwt({ ...options, algorithms: [] }), /JWT/)
  assert.throws(() => jwt({ ...options, algorithms: ['none'] }), /JWT/)
  const mcp = defineMcp({
    name: 'access-token', auth: jwt(options),
    tools: { profile: { execute: (_, ctx) => ({ ...ctx.user, scopes: ctx.scopes }) } },
  })
  t.after(() => mcp.close())
  const now = Math.floor(Date.now() / 1000)
  const sign = (overrides: Record<string, unknown> = {}, header = {}, secret = key) => new SignJWT({
    sub: 'ada', iss: issuer, aud: resource, exp: now + 300, scope: 'read edit', ...overrides,
  }).setProtectedHeader({ alg: 'HS256', typ: 'at+jwt', ...header }).sign(secret)
  for (const invalid of [
    sign({ exp: now - 60 }), sign({ exp: undefined }), sign({ sub: '' }), sign({ aud: 'another-resource' }),
    sign({ iss: 'https://different.example.test' }), sign({ nbf: now + 60 }), sign({ scope: ['read'] }),
    sign({ cnf: { jkt: 'requires-proof' } }), sign({ scope: 'read  edit' }), sign({}, { typ: 'JWT' }),
    sign({}, { alg: 'HS512' }), sign({}, {}, randomBytes(64)),
  ]) {
    assert.equal((await post(mcp, token(await invalid))).status, 401)
  }
  assert.equal((await post(mcp, token(await sign({ scope: 'edit' })))).status, 403)
  await mcp.listen(0)
  const valid = await lab(mcp.url, ['call', 'profile'], { bearer: await sign() })
  assert.deepEqual(valid.result.structuredContent, { id: 'ada', scopes: ['read', 'edit'] })
})

test('session adapters only map verified Auth.js users and Clerk user sessions', async t => {
  let session: { user?: { id: string; role: string }; expires: string } | null = null
  const auth = authJs(() => session, { scopes: value => [value.user!.role] })
  const tools = { profile: { scopes: ['reader'], execute: (_: unknown, ctx: { user: object }) => ctx.user } }
  const app = defineMcp({ name: 'auth-js', auth, tools })
  t.after(() => app.close())
  const user = { id: 'reader', role: 'reader' }
  const expires = new Date(Date.now() + 300000).toISOString()
  for (session of [null, { expires }, { user, expires: 'invalid' }, { user, expires: new Date(0).toISOString() }]) {
    assert.equal((await post(app)).status, 401)
  }
  session = { user, expires }
  assert.deepEqual((await result(await post(app, {}, 'profile'))).structuredContent, user)

  const authorizedParties = ['https://example.test'] as const
  type Session = { isAuthenticated: true; tokenType: 'session_token'; userId: string }
  let clerkSession: Session | { isAuthenticated: false } | null = null
  const client = {
    async authenticateRequest(request: Request, options: unknown) {
      assert.deepEqual(options, { authorizedParties, acceptsToken: 'session_token' })
      assert.equal(request.url, resource)
      return { isAuthenticated: !!clerkSession, toAuth: () => clerkSession }
    },
  }
  const bridge = clerk(client, { authorizedParties, scopes: s => [s.userId] })
  const other = defineMcp({ name: 'clerk', auth: bridge, tools })
  t.after(() => other.close())
  const invalidSessions: (Session | { isAuthenticated: false } | null)[] = [
    null, { isAuthenticated: false },
    // @ts-expect-error A misconfigured provider can return an API key at runtime.
    { isAuthenticated: true, tokenType: 'api_key', userId: 'reader' },
  ]
  for (clerkSession of invalidSessions) {
    assert.equal((await post(other)).status, 401)
  }
  clerkSession = { isAuthenticated: true, tokenType: 'session_token', userId: 'reader' }
  assert.deepEqual((await result(await post(other, {}, 'profile'))).structuredContent, { id: 'reader' })
})
