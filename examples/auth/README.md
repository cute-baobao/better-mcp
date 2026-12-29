# Protecting MCP tools with Better Auth

[简体中文](./README.zh-CN.md) · [Project README](../../README.md)

Run `npm ci` and `npm run test:auth` in the repository. The tests create temporary accounts and loopback servers, then drive them with MCP Test Lab. Both examples use in-memory storage and disposable secrets. No hosted accounts are needed.

**Type checking in Node projects.** If Better Auth 1.7.32 declarations report a missing `bun:sqlite` module with `skipLibCheck: false`, run `npm install -D bun-types@1.5.0`. Append `"bun-types/sqlite"` to `compilerOptions.types` in `tsconfig.json`, retaining `"node"` and your other entries. This loads only SQLite declarations. No Bun runtime is required.

## Reuse an application session

Pass your existing server-side Better Auth instance to the adapter. The [session example](./mcp.ts) also enables Better Auth's `bearer({ requireSignature: true })` plugin for clients using a session token. Cookie-only applications can omit that plugin.

```ts
import { defineMcp } from '@redbao/better-mcp'
import { betterAuth } from '@redbao/better-mcp/better-auth'
import { auth } from './auth.ts'
import { permissionsFor, listNotes } from './notes.ts'

export const mcp = defineMcp({
  name: 'notes',
  auth: betterAuth(auth, {
    requiredScopes: ['notes:read'],
    scopes: ({ user }) => permissionsFor(user.id),
  }),
  tools: {
    mine: { execute: (_, ctx) => listNotes({ ownerId: ctx.user.id }) },
    profile: {
      scopes: ['profile:read'],
      execute: (_, ctx) => ({ name: ctx.user.name }),
    },
  },
})
```

Your `permissionsFor` function returns the current user's grants as a string array or a promise. Without a `scopes` callback, a session gets no grants. Read permissions from trusted server data. Check tenant and record ownership in your application.

- Each POST goes through `auth.api.getSession`. With a database or secondary storage, the adapter skips the cookie cache to check revocation. In cookie-only deployments, revocation depends on your session policy.
- An explicit `Authorization` header takes precedence. A rejected token never falls back to an ambient cookie. Keep login and refresh on the application's Better Auth routes.
- `context` and inline tools receive a typed `ctx.user`, read-only `ctx.scopes` and `ctx.request`. Keep full sessions, headers and tokens out of tool results.
- `requiredScopes` protects the entire endpoint. A tool requires every scope it declares. The server checks access during discovery and again on direct calls.

## Authorize external MCP clients with OAuth

Use the [Hono example](./oauth.ts) and [Better Auth MCP guide](https://better-auth.com/docs/plugins/mcp) when clients need discovery, login and consent. This adapter delegates access token verification to the official `@better-auth/mcp` plugin. The verified `sub` becomes `ctx.user.id` and the `scope` claim supplies `ctx.scopes`.

```sh
npm install better-auth@^1.7.32 @better-auth/mcp@^1.7.32
```

```ts
import { betterAuthOAuth } from '@redbao/better-mcp/better-auth/oauth'

const resource = 'https://app.example.com/mcp'
const plugin = betterAuthOAuth(auth, { resource, requiredScopes: ['notes:read'] })
// Pass auth: plugin to defineMcp.
```

1. Configure Better Auth with `jwt({ disableSettingJwtHeader: true })`, `disabledPaths: ['/token']` and `mcp({ resource, loginPage, consentPage, scopes })`. Both resource settings must match the canonical MCP endpoint. Use HTTPS in production.
2. Route `/api/auth/*`, `/.well-known/oauth-protected-resource/mcp` and `/.well-known/oauth-authorization-server/api/auth` to `auth.handler`. Mount `toHonoHandler(mcp)` or another HTTP adapter at `/mcp`. Update the discovery paths when changing the mount paths.
3. Provide durable storage, secrets, login and consent pages, a client registration policy and permissions. Tests pre-register a local client, grant consent through the server API and exchange a code using PKCE S256. Test Lab then uses the access token.

## Other optional entry points

| Import from | Usage | Provide |
| --- | --- | --- |
| `@redbao/better-mcp/auth` | `apiKey(verify, { header: 'x-api-key' })` | Verify a single header value. The default is `x-api-key` |
| `@redbao/better-mcp/auth` | `bearer(verify)` | Verify the token in `Authorization: Bearer …` |
| `@redbao/better-mcp/auth` | `defineAuth(request => readIdentity(request))` | A server-side identity check |
| `@redbao/better-mcp/auth/jwt` | `jwt({ key, issuer, audience, algorithms: ['RS256'] })` | Install `jose@^6.3.1`. Use a trusted key or JWKS resolver |
| `@redbao/better-mcp/clerk` | `clerk(client, { authorizedParties: ['https://app.example.com'] })` | A Clerk backend client and allowed origins. Only user sessions are accepted |
| `@redbao/better-mcp/auth-js` | `authJs(() => auth())` | An Auth.js server session reader bound to the current request |

For `apiKey` and `bearer`, return `{ user, scopes?, expiresAt? }` or `null` from `verify(value, request)`. Promises are supported. Use a `Date` for `expiresAt`. The same return type applies to `defineAuth`. Unexpected verifier failures return a generic 500 and skip execution. JWTs require `sub`, `exp` and, by default, `typ: at+jwt`. This bearer adapter rejects tokens with a `cnf` claim that require proof of possession. Clerk and Auth.js accept a `scopes` callback like the Better Auth session adapter.

## Test with MCP Test Lab

In an application with this library and `mcp-test-lab@^2.1.2`, specify an authorized test endpoint with `--url`. It is mutually exclusive with `--entry`. Authenticated instances only serve HTTP. Local `mcp.call()` and stdio are disabled. Supply `MCP_LAB_BEARER` (raw token) or `MCP_LAB_HEADERS` (custom header JSON) through the environment or CI secrets. Keep credentials out of commands, URLs, cases and snapshots. Test Lab reserves the Cookie header. Exercise browser cookies with `mcp.fetch()` or a framework route test.

```sh
npx --no-install @redbao/better-mcp --url http://127.0.0.1:3000/mcp inspect
npx --no-install @redbao/better-mcp --url http://127.0.0.1:3000/mcp call profile
npx --no-install @redbao/better-mcp --url http://127.0.0.1:3000/mcp cases ./mcp-cases.json
```

These commands assume a listening application. The repository's `npm run test:auth` starts its own listeners. Review write operations before replay. The [editor cases](./mcp-cases.json) should succeed. For a [direct write by a reader](./write.json) the test checks for HTTP 403 and zero writes.

| Condition | Expected behavior |
| --- | --- |
| Missing, invalid or expired session | 401. The CLI exits 2 on connection failure |
| Missing endpoint scope | 403. Discovery is denied |
| Missing tool scope | The tool is hidden. Direct `tools/call` returns 403. A failed case exits 1 |
| All required grants | The tool is visible and callable. Successful cases exit 0 |

The CLI's `call` checks the tool list first. Use `cases` to exercise direct calls to hidden tools. Compare `snapshot` and `diff` using the same identity unless you intend to compare permissions.
