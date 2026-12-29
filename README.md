# better-mcp

[简体中文](./README.zh-CN.md) · [npm](https://www.npmjs.com/package/@redbao/better-mcp) · [CI](https://github.com/cute-baobao/better-mcp/actions/workflows/ci.yml) · [MIT](./LICENSE)

Define MCP tools as a TypeScript object. Call them directly in a test, mount them on an HTTP route, or run them over stdio.

```ts
import { defineMcp } from '@redbao/better-mcp'
import { z } from 'zod'

export const mcp = defineMcp({
  name: 'demo',
  tools: {
    ping: () => 'pong',
    add: {
      input: { a: z.number(), b: z.number() },
      execute: ({ a, b }) => a + b,
    },
  },
})

const total = await mcp.call('add', { a: 2, b: 3 }) // 5, inferred as number
```

The keys are the public tool names. TypeScript checks the name, arguments and return type of each call.

## Try it

Use Node.js 22.18+ and an ESM project. The package ships only ES modules. Enable TypeScript strict mode and use `NodeNext` or `bundler` module resolution.

```sh
git clone https://github.com/cute-baobao/better-mcp.git
cd better-mcp
npm ci
node examples/local.ts
```

The [tabletop example](./examples/mcp.ts) runs `ping`, `add`, `roll` and `score` without opening a port. To serve the same tools over HTTP, run `node examples/http.ts` and connect an MCP client to `http://127.0.0.1:3000/mcp`.

### Install in another project

Install [`@redbao/better-mcp`](https://www.npmjs.com/package/@redbao/better-mcp). The unscoped name `better-mcp` belongs to a different package. The installed CLI is called `better-mcp`.

```sh
npm install @redbao/better-mcp zod@4
```

For production, run `npm ci --omit=dev` in the consuming app. Install MCP Test Lab only as a dev dependency in the project where you run the CLI. Version 0.0.1 also declared it as an optional peer, so npm could retain it and its client dependencies. If you are pinned to 0.0.1, use `npm ci --omit=dev --omit=optional` only if the app can run without **all** optional dependencies.

### Install the Agent Skill (optional)

Run this command from your project's root to install the [better-mcp skill](./.agents/skills/better-mcp/SKILL.md). It guides coding agents through defining, mounting and testing MCP tools.

```sh
npx skills add cute-baobao/better-mcp --skill better-mcp
```

## For coding agents and CI

The [project skill](./.agents/skills/better-mcp/SKILL.md) and [AGENTS.md](./AGENTS.md) describe the local workflow. After `npm ci` in this checkout, try the tabletop server.

```sh
npm run --silent mcp -- inspect
npm run --silent mcp -- call add --args '{"a":24,"b":18}'
npm run --silent mcp -- cases
```

The CLI uses [MCP Test Lab](https://github.com/cute-baobao/mcp-test-lab) to open a short-lived stdio session with `examples/mcp.ts`. Each command speaks MCP and exits. No port, browser, or model is needed. The example call returns `"42"` in `result.content[0].text`.

### In an application

After installing the package, add the optional test client to your ESM application and create a starter in the current directory.

```sh
npm install -D mcp-test-lab@^2.1.2
npx --no-install @redbao/better-mcp init
npx --no-install @redbao/better-mcp list tools
npx --no-install @redbao/better-mcp cases
```

`init` creates [a definition and a case file](./examples/starter) and appends guidance to `AGENTS.md` once. It stops if `mcp.ts` or `mcp-cases.json` already exists. Use `agent-init` to add just the guidance to an existing app.

```sh
npx --no-install @redbao/better-mcp inspect
npx --no-install @redbao/better-mcp snapshot > before.json
# After editing tools, check which were added, removed or changed
npx --no-install @redbao/better-mcp diff before.json
```

- Export `mcp` or a default server from `mcp.ts` in the working directory. Use `--entry` for another TypeScript or ESM file that Node can load directly. Imports execute top-level code. Use trusted definitions and put `listen()` and `stdio()` in separate startup modules.
- `inspect` and `list tools` discover tools without calling them. `call` checks arguments against the advertised schema first. Use `--args -` to read JSON from stdin. `cases [file]` defaults to `mcp-cases.json` beside the entry. It can send invalid input to test error paths. Review cases for side effects before replay.
- Each command prints one JSON document to stdout. Exit `0` means success, `1` indicates an operation failure, failed assertion or changed tool catalog, and `2` signals input or setup errors. `diff` compares advertised names, descriptions, schemas and other metadata. Test behavior with `cases`.
- Choose a revision with `--protocol legacy|modern|auto`. Set the per-operation timeout in milliseconds with `--timeout 5000`. Tool results can contain private information.
- For the visual inspector, run `npx --no-install mcp-test-lab --config examples/lab.json` in the checkout and select the `tabletop` stdio profile. Use the same [case file](./examples/mcp-cases.json) with Test Lab's `cases ... --url` to check a local HTTP route.

## Define a tool

Use a function for a tool with no arguments. Use an object when you need a description, input or context. To move a tool to its own module, wrap its definition in `defineTool`.

```ts
// tools.ts
import { defineTool } from '@redbao/better-mcp'
import { z } from 'zod'

export const measure = defineTool({
  description: 'Count the characters in a label',
  annotations: { readOnlyHint: true, openWorldHint: false },
  input: { label: z.string().transform(s => s.length) },
  execute: ({ label }) => label, // number
})
```

```ts
// mcp.ts
import { defineMcp } from '@redbao/better-mcp'
import { z } from 'zod'
import { measure } from './tools.js'

function getLatency({ percentile }: { percentile: number }) {
  return { percentile, ms: 128 } // Sample data
}

export const mcp = defineMcp({
  name: 'metrics',
  context: ({ request }) => ({ source: request ? 'http' : 'local' }),
  tools: {
    length: measure,
    latency: {
      input: z.object({ percentile: z.number().min(0).max(100).default(70) }),
      execute: getLatency,
    },
    source: { execute: (_, ctx) => ctx.source },
  },
})

await mcp.call('length', { label: 'hello' }) // 5
await mcp.call('latency')                   // { percentile: 70, ms: 128 }
await mcp.call('source')                    // 'local'
```

- Inline tools and `defineTool` accept `annotations` with `title`, `readOnlyHint`, `destructiveHint`, `idempotentHint` and `openWorldHint`. Only visible tools advertise these hints in `tools/list`. Use scopes for access control.
- Callers pass raw inputs. `execute` gets the parsed values after defaults, refinements and transforms, including asynchronous ones. Omit the argument if all fields are optional or defaulted.
- A field map rejects unknown keys. A supplied Zod object keeps its own unknown-key policy. Tool discovery uses the input side of the JSON Schema. Registration fails early if Zod cannot describe it.
- The context factory runs once per validated call. Put `context` before `tools` so TypeScript can infer its fields in inline tools. If you put it last, annotate its parameter with the exported `BaseContext` type.
- Standalone tools infer `ctx.signal` and optional `ctx.request`. For a tool that needs a user, annotate the second argument of `execute` with `AuthenticatedContext<User>` from `@redbao/better-mcp`. HTTP tools can read headers and the URL. The transport owns the request body.
- Use tool names of 1–128 ASCII letters, digits, dots, hyphens or underscores. Object prototype keys such as `constructor` are reserved.

## Run the server

| Entry point | Behavior |
| --- | --- |
| `await mcp.call(name, input?)` | Validates locally and returns the original value. Errors reject the promise. |
| `mcp.fetch(request)` | Accepts a web `Request` and returns a `Promise<Response>`. Safe to pass as a detached function. |
| `await mcp.listen(3000)` | Serves `/mcp` on `127.0.0.1`. Use port `0` and read `mcp.url` for an available port. |
| `await mcp.stdio()` | Reads stdin and writes MCP messages to stdout. Send application logs to stderr. |
| `await mcp.close()` | Stops the instance and signals cancellation. Create a new instance to restart. |

### HTTP route

For a Next.js App Router route, export the handler directly.

```ts
// app/api/mcp/route.ts
import { mcp } from '@/lib/mcp'

export const POST = mcp.fetch
```

HTTP uses stateless Streamable HTTP. The handler accepts POST and returns 405 for other methods. Requests with an `Origin` must match the request URL's origin. The local listener also checks the Host header. Authentication is off by default. The context factory does not run during discovery.

### Single JSON responses

The default legacy endpoint requires `Accept: application/json, text/event-stream` and streams results. For older JSON-RPC clients that use `response.json()`, opt in on the server.

```ts
import { defineMcp } from '@redbao/better-mcp'

const mcp = defineMcp({
  name: 'counter',
  http: { responseMode: 'json' },
  tools: { read: () => ({ count: 0 }) },
})

const response = await mcp.fetch(new Request('http://localhost/mcp', {
  method: 'POST',
  headers: { 'content-type': 'application/json', accept: 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'read' } }),
}))
if (!response.ok) throw new Error(`HTTP ${response.status}`)
if (response.status !== 202) {
  const message = await response.json()
  if (message.error) throw new Error(message.error.message)
  console.log(message.result.structuredContent) // { count: 0 }
}
await mcp.close()
```

This mode also accepts a missing `Accept` or `*/*` for legacy POSTs. Notifications can return an empty 202. Modern requests still require a valid protocol envelope and matching headers. JSON mode drops intermediate notifications. Keep the default for progress updates. Subscription streams still use SSE.

For legacy batches, a successful JSON response is an array even when only one item needs a reply. A batch of notifications returns an empty 202. An empty request array returns 400.

### HTTP memory benchmark

After `npm ci` in the repository, run `npm run bench:http`. It compares 10,000 sequential local calls, raw SDK requests, default Fetch requests and JSON responses in separate processes. It consumes each response and records RSS and heap usage after GC every 1,000 calls. The HTTP cases use legacy POSTs without a network socket.

For small containers, compare with `node --expose-gc --max-old-space-size=48 --max-semi-space-size=2 scripts/bench-http.ts fetch`. These flags tune V8 heap spaces. RSS can exceed them. Test realistic concurrency and payloads before adopting smaller heaps. Reuse the handler across requests and use `call` only for trusted local work without HTTP authentication.

### Optional authentication

Pass `auth: betterAuth(auth)` to protect the entire HTTP endpoint using your existing Better Auth instance. To restrict individual tools, load grants from your application's permission store.

```ts
import { defineMcp } from '@redbao/better-mcp'
import { betterAuth } from '@redbao/better-mcp/better-auth'
import { auth, permissionsFor } from './auth.ts'

export const mcp = defineMcp({
  name: 'notes',
  auth: betterAuth(auth, { scopes: ({ user }) => permissionsFor(user.id) }),
  tools: {
    profile: {
      scopes: ['notes:read'],
      execute: (_, ctx) => ({ id: ctx.user.id, name: ctx.user.name }),
    },
  },
})
```

- Each request needs valid credentials. Missing, invalid and expired sessions return 401. Tools without `scopes` still require authentication.
- `requiredScopes` applies to the whole endpoint. Each tool requires all its `scopes`. Unauthorized tools disappear from the list. Calling one directly returns 403 before validation or execution. Check ownership of individual records using `ctx.user` in your application.
- Declaring tool scopes without an auth plugin fails at registration. Authenticated instances serve HTTP only. Local `mcp.call()` and `mcp.stdio()` are unavailable. Test with `mcp.fetch()` or `better-mcp --url <endpoint> inspect`.

See the [auth and testing guide](./examples/auth/README.md) for Better Auth sessions, [OAuth with Hono](./examples/auth/oauth.ts), API keys, Bearer, JWT, Clerk, Auth.js and custom plugins. The core package installs none of the auth providers.

### Framework adapters

Import the adapter from its ESM subpath. The core installs no web frameworks and never loads the test CLI. The [Hono mount](./examples/hono.ts) works unchanged with `auth` and with host middleware.

```ts
import { Hono } from 'hono'
import { toHonoHandler } from '@redbao/better-mcp/hono'
import { mcp } from './mcp.ts'

const app = new Hono()
app.all('/mcp', toHonoHandler(mcp))
export default app
```

| Framework | Import from | Mount |
| --- | --- | --- |
| Hono 4 / 5 | `@redbao/better-mcp/hono` | `app.all('/mcp', toHonoHandler(mcp))` |
| Express | `@redbao/better-mcp/express` | `app.all('/mcp', toExpressHandler(mcp))` |
| Fastify | `@redbao/better-mcp/fastify` | `app.all('/mcp', toFastifyHandler(mcp))` |
| Koa | `@redbao/better-mcp/koa` | `router.all('/mcp', toKoaHandler(mcp))` |
| Next.js App Router | `@redbao/better-mcp/next-js` | `export const { GET, POST, DELETE } = toNextJsHandler(mcp)` |
| Nuxt | `@redbao/better-mcp/nuxt` | `export default toNuxtHandler(mcp)` in `server/api/mcp.ts` |
| Node.js HTTP | `@redbao/better-mcp/node` | `createServer(toNodeHandler(mcp))` with host and route checks in the app |

Use your project's framework. The Nuxt adapter needs a resolvable `h3` 1.15.11+ or 2.x. Hono middleware can use `c.req.json()` to cache the body. Reading `c.req.raw` directly consumes it. Express works before or after `express.json()`. Koa owns the streaming response and may report a disconnected client to its `error` listener as `ERR_STREAM_PREMATURE_CLOSE`.

Stdio checks require a server without `auth`. Exercise HTTP middleware and permissions through [route tests](./test/adapters.test.ts) or the CLI's `--url` option.

### Stdio client

Point your client at [the stdio entry](./examples/stdio.ts) after running `npm ci` in the checkout.

```json
{
  "mcpServers": {
    "tabletop": {
      "command": "node",
      "args": ["/absolute/path/to/better-mcp/examples/stdio.ts"]
    }
  }
}
```

## Results and errors

| JavaScript result | MCP result |
| --- | --- |
| String, number, boolean, `null` | Text |
| JSON object | `structuredContent` and JSON text |
| Array | `structuredContent: { items: [...] }` and JSON text of the array |
| `undefined` | Empty content |
| Promise | The resolved value follows the same rules |

Use JSON-compatible data over MCP. Invalid inputs yield a tool error with field information. Execution and serialization failures return a generic tool error to keep internal details private. Unknown tools produce protocol errors. Use `mcp.call` to inspect the original exception locally.

## Development

- `npm test` builds the package and checks [types](./type-tests/contract.ts), editor completion, framework routes, CLI behavior and both transports with MCP revisions `2025-11-25` and `2026-07-28`.
- `npm run --silent test:lab` replays the tabletop cases over stdio after a build. The Hono tests reuse them over HTTP.
- `npm run test:auth` uses local Better Auth accounts and MCP Test Lab to check login, permission changes, expiration, revocation and OAuth authorization code exchange without a hosted account.
- `npm run test:package` packs the library and installs it in a temporary ESM project. It checks core imports without framework dependencies, then installs the optional peers and runs the starter CLI.

## Releases

[CI](./.github/workflows/ci.yml) checks pull requests and pushes to `main` on Node 22.18, 24 and 26. The [publish workflow](./.github/workflows/publish.yml) runs the same checks for stable version tags such as `v0.0.2`. It checks that the commit is on `main` and the tag matches `package.json`, publishes the tested archive using npm Trusted Publishing, then verifies the registry integrity. See the [maintainer guide](./RELEASING.md).
