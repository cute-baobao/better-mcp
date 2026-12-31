# Using better-mcp

[Quick start](./quick-start.md) · [API reference](./api.md) · [Plugins](./plugins.md) · [Benchmarks](./bench.md) · [Upgrade](./upgrade.md) · [简体中文](./guide.zh-CN.md)

Start with [a single-file server](./quick-start.md), then learn how to [define a tool](#define-a-tool), [mount an HTTP route](#http-route) or [connect over stdio](#stdio-client).

## Run the repository example

Use Node.js 22.18+ and an ESM project. The package ships only ES modules. Enable TypeScript strict mode and use `NodeNext` or `bundler` module resolution.

```sh
git clone https://github.com/cute-baobao/better-mcp.git
cd better-mcp
npm ci
node examples/local.ts
```

The [tabletop example](../examples/mcp.ts) runs `ping`, `add`, `roll` and `score` without opening a port. To serve the same tools over HTTP, run `node examples/http.ts` and connect an MCP client to `http://127.0.0.1:3000/mcp`.

## For coding agents and CI

The [project skill](../.agents/skills/better-mcp/SKILL.md) and [AGENTS.md](../AGENTS.md) describe the local workflow. After `npm ci` in this checkout, try the tabletop server.

```sh
npm run --silent mcp -- inspect
npm run --silent mcp -- call add --args '{"a":24,"b":18}'
npm run --silent mcp -- cases
```

The CLI uses [MCP Test Lab](https://github.com/cute-baobao/mcp-test-lab) to open a short-lived stdio session with `examples/mcp.ts`. Each command speaks MCP and exits. No port, browser, or model is needed. The example call returns `"42"` in `result.content[0].text`.

### In an application

After [installing the package](./quick-start.md#install), run these commands in an ESM project without an existing `mcp.ts` or `mcp-cases.json`. The starter imports Zod directly. If you chose another package manager, use it for these dependencies too.

```sh
npm install zod@4
npm install -D mcp-test-lab@2.1.2
npx --no-install @redbao/better-mcp init
npx --no-install @redbao/better-mcp list tools
npx --no-install @redbao/better-mcp cases
```

`init` creates [a definition and a case file](../examples/starter) and appends guidance to `AGENTS.md` once. Use `agent-init` to add just the guidance to an existing app.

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
- For the visual inspector, run `npx --no-install mcp-test-lab --config examples/lab.json` in the checkout and select the `tabletop` stdio profile. Use the same [case file](../examples/mcp-cases.json) with Test Lab's `cases ... --url` to check a local HTTP route.

### Diagnostics and case drafts

```sh
npx --no-install @redbao/better-mcp doctor
npx --no-install @redbao/better-mcp validate
npx --no-install @redbao/better-mcp explain add
npx --no-install @redbao/better-mcp export
npx --no-install @redbao/better-mcp generate cases --tool add --out draft.json
```

Use a trusted entry. Local checks import the module and run top-level code. Keep startup and side effects in a separate file. The diagnostic child isolates stdout and discards arbitrary startup logs. It is not a sandbox. A local validation uses the same installed better-mcp package as the CLI. Authenticated definitions are checked without listing private tools. Use `--url` on an authorized test endpoint to check the tools visible to one identity.

| Command | Result |
| --- | --- |
| `doctor` | Checks the Test Lab installation and definition. Each diagnostic includes code, location, severity and fix. Missing annotations produce a warning. |
| `validate` | Checks registration, schema and scope requirements. Local validation works without Test Lab. `result.importsEntry` records whether local import was attempted. With `--url`, only the visible contract can be checked. |
| `explain <name>` | Returns `result.tool` or `TOOL_NOT_FOUND`, with the same result for hidden and unknown names. |
| `export` | Returns the visible `result.tools` from discovery. Save this JSON to a new file for `diff`. |
| `generate cases` | Returns `result.cases`, `manual` paths and `requiresReview`. Use `--tool` to select a single visible tool and `--out` for a new Test Lab JSON file. |

All five commands avoid business calls. A draft can include valid inputs, a missing required field, a type mismatch and an unknown tool. Generated examples are heuristic. Review side effects and permissions, replace `<REVIEW>` placeholders and add expected values. For the starter's generated add(1, 1), add `"equals": { "/result/content/0/text": "2" }` under the first `expect`. Only then run `npx --no-install @redbao/better-mcp cases draft.json` in an isolated project. Test Lab accepts up to 200 cases per file.

Each command emits one JSON document. Exit 0 means success, 1 a failed check or contract change, and 2 invalid input or setup. A failed diagnosis can report several problems at once. Fix errors before replaying any tools.

## Define a tool

Use a function for a tool with no arguments. Use an object when you need a description, input or context. To move a tool to its own module, wrap its definition in `defineTool`.

This example uses Zod to turn a string into its length. Install `zod@4` in your project if needed. Save all three files together in a new folder inside the project to keep the example separate from any existing `mcp.ts`.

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
import { measure } from './tools.ts'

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
```

Keep calls in a separate file so the CLI can import `mcp.ts` without executing any tools.

```ts
// check.ts
import { mcp } from './mcp.ts'

console.log(await mcp.call('length', { label: 'hello' })) // 5
console.log(await mcp.call('latency')) // { percentile: 70, ms: 128 }
console.log(await mcp.call('source')) // local
await mcp.close()
```

Run the check from the folder containing the three files.

```sh
node check.ts
```

- Inline tools and `defineTool` accept `annotations` with `title`, `readOnlyHint`, `destructiveHint`, `idempotentHint` and `openWorldHint`. Only visible tools advertise these hints in `tools/list`. Use scopes for access control.
- Callers pass raw inputs. `execute` gets the parsed values after defaults, refinements and transforms, including asynchronous ones. Omit the argument if all fields are optional or defaulted.
- A field map rejects unknown keys. A supplied Zod object keeps its own unknown-key policy. Tool discovery uses the input side of the JSON Schema. Registration fails early if Zod cannot describe it.
- The context factory runs once per validated call. Put `context` before `tools` so TypeScript can infer its fields in inline tools. If you put it last, annotate its parameter with the exported `BaseContext` type.
- Standalone tools infer `ctx.signal` and optional `ctx.request`. For a tool that needs a user, annotate the second argument of `execute` with `AuthenticatedContext<User>` from `@redbao/better-mcp`. HTTP tools can read headers and the URL. The transport owns the request body.
- Use tool names of 1–128 ASCII letters, digits, dots, hyphens or underscores. Object prototype keys such as `constructor` are reserved.

### Execution limits

```ts
import { defineMcp } from '@redbao/better-mcp'

const mcp = defineMcp({
  name: 'inventory',
  tools: {
    list: {
      timeout: 1500,
      concurrency: 3,
      output: { maxBytes: 8192, text: 'Inventory summary' },
      execute: async (_, { signal }) => {
        signal.throwIfAborted()
        return { items: ['pen', 'paper'] }
      },
    },
  },
})
```

All limits are opt-in. No migration is needed. Use positive integers. Invalid configuration fails at registration.

- `timeout` runs in milliseconds after authorization and input parsing. It includes context setup, middleware, tool execution and asynchronous result mapping, up to 2,147,483,647 ms. It does not cover serialization or network writes. A timeout aborts the tool signal and returns `TOOL_TIMEOUT`. Pass the signal to downstream operations. A timer cannot interrupt blocking JavaScript or roll back a write.
- `concurrency` limits running work per tool on one server instance. Calls beyond the limit immediately fail with `TOOL_BUSY`. A cancelled or timed-out task still occupies its slot until the underlying work settles. Multiple workers have separate budgets.
- `output.maxBytes` counts the UTF-8 bytes of JSON.stringify on the entire success result, including content and structuredContent, before the protocol envelope, metadata and framing. `output.text` can be a string or synchronous summary function. It replaces only the text. Values over the budget return `RESULT_TOO_LARGE` without truncation. Execution and serialization can still use more memory than the response limit.

Local calls throw `ToolError` with a stable `code` and return the final mapped value on success. With output limits they also perform the wire serialization check. HTTP and stdio return `isError: true` and the same code as a text block. Client cancellation and server shutdown retain the normal transport behavior.

### Middleware

Start by [logging a ping call](./plugins.md#log-a-ping-call). Use `handle(ctx, next)` to control execution and `extend(ctx)` to add fields for the tool. Use `mapResult(value, ctx)` to [change a successful result](./plugins.md#read-arguments-and-change-a-result).

Here we combine built-in and custom middleware. Every tool gets tracing and auditing. Only `read` gets the rate limit and timer.

```ts
import { defineMcp, defineMiddleware } from '@redbao/better-mcp'
import { audit, rateLimit, trace } from '@redbao/better-mcp/middleware'

const timing = defineMiddleware({
  extend: () => ({ started: performance.now() }),
  async handle({ tool }, next) {
    try { await next() }
    finally { console.error('finished', tool) }
  },
})

const mcp = defineMcp({
  name: 'observed',
  middleware: [trace(), audit(event => console.error(JSON.stringify(event)))],
  tools: {
    read: {
      middleware: [rateLimit({ limit: 30, windowMs: 60000 }), timing],
      execute: (_, ctx) => ({ trace: ctx.traceId, elapsed: performance.now() - ctx.started }),
    },
  },
})
```

Authentication, scopes and input checks run first. A tool then acquires its execution slot, starts its deadline and builds the application context. Global middleware wraps tool middleware, which wraps execution. Use `try/finally` to unwind on failures and cooperative cancellation. The result is encoded after the chain finishes.

- Return a plain object from `extend` to add fields to the executor. Use distinct field names. The framework ignores attempts to set `user`, `scopes`, `request` or `signal` and rejects colliding application fields. Use `defineMiddleware` to keep inferred types and put the global list before `tools`.
- Call `await next()` once in `handle`. Returning without calling it rejects the tool with `TOOL_REJECTED`. A second or late call throws. A detached call still holds its slot while the tool runs.
- By default middleware sees the tool name, generated invocation ID, signal, authentication flag, scopes and a shallow read-only `locals` snapshot. Keep secrets out of these fields.
- Use `access: ['input', 'result']` for validated arguments and a snapshot of the successful result after `await next()`. Add `'user'` or `'request'` only to trusted layers that need [verified user data or HTTP headers](./plugins.md#read-a-verified-user-and-the-http-request).
- `mapResult` receives the downstream value directly. Mappers run from inner to outer on success. Output limits apply to the final value.
- The optional `/middleware` helpers use no monitoring SDK. `trace()` injects `ctx.traceId`. `audit(sink)` emits only the tool, invocation ID, authenticated flag, duration and execution outcome. It runs on completion and ignores sink errors. Use a separate durable audit mechanism when required. `rateLimit` shares one fixed window across uses of that plugin instance. Each process has independent state.

Run `npm run example:middleware` to see [the demo](../examples/middleware.ts) accept one call and reject the next. The log goes to stderr.

## Run the server

| Entry point | Behavior |
| --- | --- |
| `await mcp.call(name, input?)` | Validates locally and returns the final value after middleware. Errors reject the promise. |
| `mcp.fetch(request)` | Accepts a web `Request` and returns a `Promise<Response>`. Safe to pass as a detached function. |
| `mcp.fetchParsed(request, payload)` | Uses JSON already read by middleware, with the same HTTP checks. |
| `await mcp.listen(3000)` | Serves `/mcp` on `127.0.0.1`. Use port `0` and read `mcp.url` for an available port. |
| `await mcp.stdio()` | Reads stdin and writes MCP messages to stdout. Send application logs to stderr. |
| `await mcp.close()` | Stops the instance and signals cancellation. Create a new instance to restart. |

For a Fetch-only host, see [the Edge guide and tested runtime matrix](./edge.md).

### HTTP route

For a Next.js App Router route, export the handler directly.

```ts
// app/api/mcp/route.ts
import { mcp } from '@/lib/mcp'

export const POST = mcp.fetch
```

HTTP uses stateless Streamable HTTP. The handler accepts POST and returns 405 for other methods. Requests with an `Origin` must match the request URL's origin. The local listener also checks the Host header. Authentication is off by default. The context factory does not run during discovery.

A plain single JSON request stops waiting on disconnect or shutdown. The Fetch handler returns an empty 499 and an SSE stream closes. A disconnected client cannot receive a response. Forward `ctx.signal` to downstream operations. Cancellation does not undo writes. Oversized requests return 413 and the Node adapter drains unread bytes.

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

### Parsed request bodies

If your web framework's route middleware has already read or decompressed the JSON, pass the same request and its JSON value to `mcp.fetchParsed(request, payload)`. The handler normalizes the value to a JSON snapshot and checks the 4 MiB limit. Origin, authentication, scope, protocol and input checks still apply. Headers and cancellation come from the original request. Bound decompression in the host application and redact sensitive headers in trusted middleware when necessary.

For an unread body, pass the request straight to `mcp.fetch(request)`. The adapters reuse cached Hono JSON and parsed Express, Fastify and Koa bodies automatically.

Use the validated first argument of `execute` for tool input. The transport consumes the request body, including on legacy SSE routes. Read headers and the URL from `ctx.request`. Run checks that need the original bytes in your web framework's route middleware before dispatch.

### Small deployments

Create the server once at module scope. Use named Zod imports such as `import { number } from 'zod'` so a bundler can omit unused validators. A regular `npm ci --omit=dev` installation keeps the official MCP SDK available for every supported transport. You can also bundle a Node application with its dependencies. For example, put this local entry point next to the `mcp.ts` created by `init`.

```ts
// start.ts
import { mcp } from './mcp.ts'

await mcp.listen(3000)
console.log(mcp.url)
```

```sh
npm install -D esbuild
npx --no-install esbuild start.ts --bundle --platform=node --target=node22 --format=esm --splitting --minify --out-extension:.js=.mjs --outdir=app
node app/start.mjs
```

For this example, deploy the entire `app/` directory to a Node.js 22.18+ runtime. Keep the dynamic chunks together. This listener binds to loopback. For an existing web server, bundle its own entry point and mount `mcp.fetch` on the desired route. Check separately for any native modules and data files your application needs.

### HTTP memory benchmark

Run `npm ci` in the checkout. Each series uses a separate process. By default it reports throughput, RSS, peak RSS and V8 heap use every 1,000 calls and takes a final sample after explicit garbage collection. Pass `--gc` to collect at each checkpoint as in the original benchmark.

```sh
npm run bench:http
npm run bench:http -- json --calls=1000 --tools=4 --bytes=16384
npm run bench:http -- parsed --calls=10000 --gc
npm run bench
npm run --silent bench -- --baseline v0.0.4 --json > benchmark.json
npm run bench -- --baseline v0.0.4 --calls 12000 --capacity
```

- `call` runs locally. `sdk` is the raw SDK control. `fetch` consumes legacy SSE. `json` reads single JSON replies. `parsed` uses middleware input. `modern` sends the modern headers and envelope.
- HTTP samples consume the entire response in process without opening a socket. `--tools` sets the number of registered tools. `--bytes` adds ASCII padding to each result. Object responses include both structured data and text, so wire bytes will be higher.
- `npm run bench` builds the project and combines six in-process measurements with three HTTP scenarios. Compare a clean checkout with a trusted local ancestor tag. The benchmark runs npm ci in a temporary clone of that tag. Each HTTP round warms up with 160 calls and measures 2,400. Use `--calls 12000` for 800 warm-up calls and a longer sample on noisy hosts. The count must be a positive multiple of 16. Use `--capacity` for the optional Docker check. Without a baseline the report is informational. With a baseline the command exits 1 if median HTTP throughput falls by more than 10% or P95 or peak RSS rises by more than 15%. Repeat on the same machine before making a release decision.
- Run `npm run --silent bench:report -- --baseline ../previous` with two clean, built Git checkouts. The client and server run separately. The report includes five alternating rounds of plain, authenticated and progress requests, both SHAs, latency and startup in ms, requests/s, bytes and budget warnings. A manual CI run also uploads a trend report.
- With local Docker, cgroup v2 and a Node 22.18+ image, run `npm run bench:container -- . 900` to measure a 16-client, 15-minute workload under a 128 MiB limit. Only dist and node_modules are mounted, read-only. The published port binds to loopback.
- For a 128 MiB container, test the actual tool count, concurrency and result size. Compare with `NODE_OPTIONS="--max-old-space-size=48 --max-semi-space-size=2" npm run bench:http -- json`. These flags tune V8 heap spaces. RSS can exceed them. Run the load generator separately and check container peak usage and OOM events.
- `npm run test:package` installs a tarball in a clean project, runs `init`, then builds and runs the starter with esbuild. The initial byte count includes static imports. The total also covers lazy transport chunks.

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

See the [auth and testing guide](../examples/auth/README.md) for Better Auth sessions, [OAuth with Hono](../examples/auth/oauth.ts), API keys, Bearer, JWT, Clerk, Auth.js and custom plugins. The core package installs none of the auth providers.

### Framework adapters

Import the adapter from its ESM subpath. The core installs no web frameworks and never loads the test CLI. The [Hono mount](../examples/hono.ts) works unchanged with `auth` and with host middleware.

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

Stdio checks require a server without `auth`. Exercise HTTP middleware and permissions through [route tests](../test/adapters.test.ts) or the CLI's `--url` option.

### Stdio client

Point your client at [the stdio entry](../examples/stdio.ts) after running `npm ci` in the checkout.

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

- `npm test` builds the package and checks [types](../type-tests/contract.ts), editor completion, framework routes, CLI behavior and both transports with MCP revisions `2025-11-25` and `2026-07-28`.
- `npm run --silent test:lab` replays the tabletop cases over stdio after a build. The Hono tests reuse them over HTTP.
- `npm run test:auth` uses local Better Auth accounts and MCP Test Lab to check login, permission changes, expiration, revocation and OAuth authorization code exchange without a hosted account.
- `npm run test:package` packs the library and installs it in a temporary ESM project. It checks core imports without framework dependencies, then installs the optional peers and runs the starter CLI.

## Releases

[CI](../.github/workflows/ci.yml) checks pull requests and pushes to `main` on Node 22.18, 24 and 26. Annotated tags whose subject starts with `Dev checkpoint ` run verification only on push. After merging into main, the maintainer can manually publish an individual checkpoint as described in the maintainer guide. The [publish workflow](../.github/workflows/publish.yml) runs the same checks for stable version tags such as `v0.0.3`. It checks that the commit is on `main` and the tag matches `package.json`, publishes the tested archive using npm Trusted Publishing, then verifies the registry integrity. See the [maintainer guide](../RELEASING.md).
