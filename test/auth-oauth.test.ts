import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { getRequestListener } from '@hono/node-server'
import { createOAuthExample } from '../examples/auth/oauth.ts'
import { defineMcp } from '@redbao/better-mcp'
import { betterAuthOAuth } from '@redbao/better-mcp/better-auth/oauth'
import { lab } from './lab-client.ts'

async function issueToken(
  auth: ReturnType<typeof createOAuthExample>['auth'],
  metadata: { issuer: string; authorization_endpoint: string; token_endpoint: string },
  resource: string,
) {
  const created = await auth.api.signUpEmail({
    body: { name: 'Reader', email: 'reader@example.test', password: randomBytes(24).toString('hex') },
    asResponse: true,
  })
  assert.equal(created.status, 200)
  const cookie = created.headers.getSetCookie().map(line => line.split(';')[0]).join('; ')
  const { user } = await created.json()
  const headers = new Headers({ cookie })
  const redirect = 'http://127.0.0.1:9999/callback'
  const scope = 'notes:read'
  const client = await auth.api.adminCreateOAuthClient({
    headers,
    body: {
      client_name: 'Local test client', redirect_uris: [redirect], scope,
      grant_types: ['authorization_code'], response_types: ['code'], application_type: 'native',
      token_endpoint_auth_method: 'none', require_pkce: true, resources: [resource],
    },
  })
  const verifier = randomBytes(32).toString('base64url')
  const state = randomBytes(20).toString('base64url')
  const params = new URLSearchParams({
    client_id: client.client_id, redirect_uri: redirect, scope, resource, state, response_type: 'code',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
  })
  const login = await fetch(metadata.authorization_endpoint + '?' + params, {
    headers: { cookie, accept: 'application/json' }, redirect: 'manual',
  })
  assert.equal(login.status, 200)
  const prompt = new URL((await login.json()).url, metadata.issuer)
  assert.equal(prompt.origin, new URL(metadata.issuer).origin)
  assert.equal(prompt.pathname, '/consent')
  const consent = await auth.api.oauth2Consent({
    headers, body: { accept: true, oauth_query: prompt.search.slice(1) },
  })
  const callback = new URL(consent.url)
  assert.equal(callback.origin + callback.pathname, redirect)
  assert.equal(callback.searchParams.get('state'), state)
  assert.ok(callback.searchParams.has('code'))
  const exchange = await fetch(metadata.token_endpoint, {
    method: 'POST', redirect: 'error',
    body: new URLSearchParams({
      grant_type: 'authorization_code', client_id: client.client_id, redirect_uri: redirect,
      code: callback.searchParams.get('code')!, code_verifier: verifier, resource,
    }),
  })
  assert.equal(exchange.status, 200)
  const tokens = await exchange.json()
  assert.equal(tokens.scope, scope)
  assert.ok(tokens.access_token)
  return { bearer: tokens.access_token, user }
}

function post(url: string, token?: string) {
  return new Request(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json', accept: 'application/json, text/event-stream',
      ...(token && { authorization: 'Bearer ' + token }),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'rename' } }),
  })
}

test('Better Auth OAuth discovery, consent, PKCE, audience binding and Test Lab', async t => {
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => {
    server.close(resolve)
    server.closeAllConnections()
  }))
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const baseURL = 'http://127.0.0.1:' + address.port
  const { app, auth, mcp, resource } = createOAuthExample(baseURL)
  t.after(() => mcp.close())
  server.on('request', getRequestListener(app.fetch))

  const missing = await fetch(post(resource))
  assert.equal(missing.status, 401)
  const location = baseURL + '/.well-known/oauth-protected-resource/mcp'
  assert.ok(missing.headers.get('www-authenticate')?.includes('resource_metadata="' + location + '"'))
  const protectedResource = await (await fetch(location)).json()
  assert.equal(protectedResource.resource, resource)
  assert.deepEqual(protectedResource.authorization_servers, [baseURL + '/api/auth'])
  assert.deepEqual(protectedResource.scopes_supported, ['notes:read', 'notes:write'])
  const metadata = await (await fetch(baseURL + '/.well-known/oauth-authorization-server/api/auth')).json()
  assert.equal(metadata.issuer, protectedResource.authorization_servers[0])
  assert.equal(metadata.authorization_endpoint, metadata.issuer + '/oauth2/authorize')
  assert.equal(metadata.token_endpoint, metadata.issuer + '/oauth2/token')
  const { user, bearer } = await issueToken(auth, metadata, resource)

  const denied = await fetch(post(resource, bearer))
  assert.equal(denied.status, 403)
  const challenge = denied.headers.get('www-authenticate')
  assert.ok(challenge)
  assert.match(challenge, /insufficient_scope/)
  assert.match(challenge, /notes:read/)
  assert.match(challenge, /notes:write/)
  assert.ok(challenge.includes('resource_metadata="' + location + '"'))
  for (const protocol of ['legacy', 'modern']) {
    const options = { protocol, bearer }
    const list = await lab(resource, ['list', 'tools'], options)
    assert.deepEqual(list.result.tools.map((t: { name: string }) => t.name), ['profile'])
    const profile = await lab(resource, ['call', 'profile'], options)
    assert.deepEqual(profile.result.structuredContent, { id: user.id, scopes: ['notes:read'] })
    const direct = await lab(resource, ['cases', 'examples/auth/write.json'], options)
    assert.equal(direct.result.cases[0].http, 403)
  }

  const other = defineMcp({
    name: 'other-resource', auth: betterAuthOAuth(auth, { resource: baseURL + '/other' }),
    tools: { rename: () => assert.fail('wrong audience') },
  })
  t.after(() => other.close())
  assert.equal((await other.fetch(post(baseURL + '/other', bearer))).status, 401)
})
