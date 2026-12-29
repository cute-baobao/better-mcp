import { randomBytes } from 'node:crypto'
import { Hono } from 'hono'
import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { jwt } from 'better-auth/plugins'
import { mcp as mcpProvider } from '@better-auth/mcp'
import { defineMcp } from '@redbao/better-mcp'
import { betterAuthOAuth } from '@redbao/better-mcp/better-auth/oauth'
import { toHonoHandler } from '@redbao/better-mcp/hono'

/** Local OAuth fixture. A real app supplies persistent storage, secret, login and consent pages. */
export function createOAuthExample(baseURL: string) {
  const resource = new URL('/mcp', baseURL).href
  const auth = betterAuth({
    baseURL,
    secret: randomBytes(32).toString('base64url'),
    database: memoryAdapter({
      user: [], session: [], account: [], verification: [], jwks: [],
      oauthClient: [], oauthAccessToken: [], oauthRefreshToken: [], oauthConsent: [],
      oauthClientAssertion: [], oauthResource: [], oauthClientResource: [],
    }),
    emailAndPassword: { enabled: true },
    telemetry: { enabled: false },
    disabledPaths: ['/token'],
    plugins: [
      jwt({ disableSettingJwtHeader: true }),
      mcpProvider({
        resource,
        loginPage: '/login',
        consentPage: '/consent',
        scopes: ['openid', 'notes:read', 'notes:write'],
        refreshTokenReuseInterval: 0,
      }),
    ],
  })

  const mcp = defineMcp({
    name: 'notes-oauth',
    auth: betterAuthOAuth(auth, { resource, requiredScopes: ['notes:read'] }),
    tools: {
      profile: { execute: (_, ctx) => ({ id: ctx.user.id, scopes: ctx.scopes }) },
      rename: { scopes: ['notes:write'], execute: () => 'ok' },
    },
  })
  const app = new Hono()
  app.on(['GET', 'POST'], '/api/auth/*', c => auth.handler(c.req.raw))
  app.on(['GET', 'HEAD'], '/.well-known/oauth-protected-resource/mcp', c => auth.handler(c.req.raw))
  app.get('/.well-known/oauth-authorization-server/api/auth', c => auth.handler(c.req.raw))
  app.all('/mcp', toHonoHandler(mcp))
  return { app, auth, mcp, resource }
}
