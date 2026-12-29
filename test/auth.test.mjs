import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { SignJWT } from 'jose'
import { z } from 'zod'
import { defineMcp, defineTool } from '@redbao/better-mcp'
import { apiKey, bearer, defineAuth } from '@redbao/better-mcp/auth'
import { jwt } from '@redbao/better-mcp/auth/jwt'
import { authJs } from '@redbao/better-mcp/auth-js'
import { betterAuthOAuth } from '@redbao/better-mcp/better-auth/oauth'
import { clerk } from '@redbao/better-mcp/clerk'
import { lab } from './lab-client.mjs'

const resource = 'https://example.test/mcp'
const metadata = 'https://example.test/.well-known/oauth-protected-resource/mcp'
const token = value => ({ authorization: 'Bearer ' + value })

function post(mcp, headers = {}, name, args = {}, url = resource) {
  return mcp.fetch(new Request(url, {
    method: 'POST',
    headers: { accept: 'application/json, text/event-stream', 'content-type': 'application/json', ...headers },
    body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: name ? 'tools/call' : 'tools/list',
      params: name ? { name, arguments: args } : {},
    }),
  }))
}

async function result(response) {
  assert.equal(response.status, 200)
  assert.match(response.headers.get('cache-control'), /no-store/)
  const text = await response.text()
  const event = text.split('\n').find(line => line.startsWith('data: '))
  const message = JSON.parse(event?.slice(6) ?? text)
  assert.ok(message.result)
  return message.result
}

test('auth configuration and malformed scope declarations fail at registration', () => {
  const auth = defineAuth(() => null)
  const scoped = scopes => ({ read: defineTool({ scopes, execute: () => 1 }) })
  assert.throws(() => defineMcp({ name: 'private', tools: scoped(['read']) }), /no auth/)
  assert.throws(() => defineMcp({ name: 'test', auth: {}, tools: {} }), /Invalid auth/)
  for (const scopes of ['not-an-array', [''], ['a b'], ['a"b'], ['a\nb'], [true], [null]]) {
    assert.throws(() => defineMcp({ name: 'test', auth, tools: scoped(scopes) }), /scope/)
    assert.throws(() => defineAuth(() => null, { requiredScopes: scopes }), /scope/)
  }
  for (const url of ['relative', 'http://example.test/mcp', 'https://example.test/#fragment', 'https://user@example.test/']) {
    assert.throws(() => defineAuth(() => null, { resourceMetadataUrl: url }), TypeError)
    assert.throws(() => betterAuthOAuth({}, { resource: url }), TypeError)
  }
  assert.throws(() => betterAuthOAuth({}, { resource: resource + '?id=abc' }), /query/)
  assert.throws(() => apiKey(() => null, { header: 'X My Key' }), /header/)
  assert.throws(() => clerk({}, { authorizedParties: [] }), /origins/)
})

test('provider errors, invalid identities and missing credentials fail closed before discovery', async t => {
  let checks = 0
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
  await assert.rejects(mcp.stdio(), /HTTP/)
  await assert.rejects(mcp.call('read'), /HTTP/)
  assert.equal(checks, 0)
  for (const scenario of ['missing', 'invalid', 'expired', 'bad-time', 'no-grants']) {
    const response = await post(mcp, { 'x-scenario': scenario })
    assert.equal(response.status, scenario === 'no-grants' ? 403 : 401)
    assert.ok(response.headers.get('www-authenticate').includes(metadata))
    assert.match(response.headers.get('cache-control'), /no-store/)
  }
  for (const scenario of ['throw', 'bad-scope']) {
    const failure = await post(mcp, { 'x-scenario': scenario })
    assert.equal(failure.status, 500)
    assert.deepEqual(await failure.json(), { error: 'server_error' })
  }
  assert.deepEqual((await result(await post(mcp, { 'x-scenario': 'ok' }))).tools, [])
})

test('scopes filter tools and reject direct calls before input transforms, context and execution', async t => {
  const effects = []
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
    assert.ok(challenge.includes(metadata))
    assert.match(challenge, /scope="write base"/)
  }
  assert.deepEqual(effects, [])
  const granted = await result(await post(mcp, token('write'), 'rename', { name: 'New' }))
  assert.equal(granted.content[0].text, 'New')
  assert.deepEqual(effects, ['parsed', 'context', 'ran'])
})

test('concurrent bearer identities are isolated and cannot be overwritten by context', async t => {
  const verified = []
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
  const options = { key, issuer, audience: resource, algorithms: ['HS256'], requiredScopes: ['read'] }
  assert.throws(() => jwt({ ...options, algorithms: [] }), /JWT/)
  assert.throws(() => jwt({ ...options, algorithms: ['none'] }), /JWT/)
  const mcp = defineMcp({
    name: 'access-token', auth: jwt(options),
    tools: { profile: { execute: (_, ctx) => ({ ...ctx.user, scopes: ctx.scopes }) } },
  })
  t.after(() => mcp.close())
  const now = Math.floor(Date.now() / 1000)
  const sign = (overrides, header, secret = key) => new SignJWT({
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
  let session = null
  const auth = authJs(() => session, { scopes: value => [value.user.role] })
  const tools = { profile: { scopes: ['reader'], execute: (_, ctx) => ctx.user } }
  const app = defineMcp({ name: 'auth-js', auth, tools })
  t.after(() => app.close())
  const user = { id: 'reader', role: 'reader' }
  const expires = new Date(Date.now() + 300000).toISOString()
  for (session of [null, { expires }, { user, expires: 'invalid' }, { user, expires: new Date(0).toISOString() }]) {
    assert.equal((await post(app)).status, 401)
  }
  session = { user, expires }
  assert.deepEqual((await result(await post(app, {}, 'profile'))).structuredContent, user)

  const authorizedParties = ['https://example.test']
  const client = {
    async authenticateRequest(request, options) {
      assert.deepEqual(options, { authorizedParties, acceptsToken: 'session_token' })
      assert.equal(request.url, resource)
      return { isAuthenticated: !!session, toAuth: () => session }
    },
  }
  const bridge = clerk(client, { authorizedParties, scopes: s => [s.userId] })
  const other = defineMcp({ name: 'clerk', auth: bridge, tools })
  t.after(() => other.close())
  for (session of [null, { isAuthenticated: false }, { isAuthenticated: true, tokenType: 'api_key', userId: 'reader' }]) {
    assert.equal((await post(other)).status, 401)
  }
  session = { isAuthenticated: true, tokenType: 'session_token', userId: 'reader' }
  assert.deepEqual((await result(await post(other, {}, 'profile'))).structuredContent, { id: 'reader' })
})
