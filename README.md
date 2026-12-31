# better-mcp

[简体中文](./README.zh-CN.md) · [Documentation](https://cute-baobao.github.io/better-mcp/) · [Quick start](./docs/quick-start.md) · [API reference](./docs/api.md) · [Guide](./docs/guide.md) · [Upgrade](./docs/upgrade.md) · [Server comparison](./docs/comparison.md) · [npm](https://www.npmjs.com/package/@redbao/better-mcp) · [CI](https://github.com/cute-baobao/better-mcp/actions/workflows/ci.yml) · [MIT](./LICENSE)

[Start an MCP server](./docs/quick-start.md) in a few lines of TypeScript. Call the same tools in a test, mount them on an HTTP route or connect a client over stdio.

## Install

Use Node.js 22.18+, ESM and strict TypeScript with NodeNext or bundler resolution. The npm package is **@redbao/better-mcp**. The unscoped name belongs to another project.

```sh
npm install @redbao/better-mcp zod@4
```

```ts
// mcp.ts
import { defineMcp } from '@redbao/better-mcp'
import { number } from 'zod'

export const mcp = defineMcp({
  name: 'calculator',
  tools: {
    ping: () => 'pong',
    add: {
      input: { a: number(), b: number() },
      execute: ({ a, b }) => a + b,
    },
  },
})
```

## Run the server

Tool keys become public names. Your editor completes the name, checks the raw input and infers the return type. Put startup code in a separate module so tests and the CLI can import the definition without opening a port.

```ts
import { mcp } from './mcp.ts'

const total = await mcp.call('add', { a: 2, b: 3 }) // 5
await mcp.listen(3000)
console.log(mcp.url) // http://127.0.0.1:3000/mcp
```

| Goal | API |
| --- | --- |
| Call a tool locally | `await mcp.call('ping')` |
| Mount a web route | `export const POST = mcp.fetch` |
| Reuse a body read by middleware | `await mcp.fetchParsed(request, payload)` |
| Listen on a free loopback port | `await mcp.listen(0)` and read `mcp.url` |
| Serve a local client | `await mcp.stdio()` and log to stderr |
| Cancel work and release resources | `await mcp.close()` |

Use [`defineTool` and context](./docs/guide.md#define-a-tool) for reusable definitions. Field maps reject unknown keys. Zod objects keep their own policy. Defaults, refinements and async transforms run before `execute`. Tool annotations such as `readOnlyHint` describe intent to clients. Enforce permissions separately.

## HTTP

Create one server per route and reuse it. The stateless handler accepts POST, rejects cross-origin requests and leaves authentication to your application or an [auth plugin](./examples/auth/README.md). Protected servers are HTTP-only. Per-tool scopes control discovery and execution.

Use `mcp.fetch(request)` for unread requests. If your middleware already parsed the JSON, `fetchParsed` reuses the headers and cancellation signal without creating another request stream. The normalized JSON body is limited to 4 MiB. Use validated tool arguments in your handler. The transport consumes the body. The [adapters](./docs/guide.md#framework-adapters) cover Hono, Express, Fastify, Koa, Next.js, Nuxt and Node HTTP.

### Single JSON responses

Legacy clients normally send `Accept: application/json, text/event-stream` and consume SSE. For clients using `response.json()`, opt in when defining the server.

```ts
const counters = defineMcp({
  name: 'counters',
  http: { responseMode: 'json' },
  tools: { read: () => ({ count: 0 }) },
})
```

JSON mode also accepts `application/json`, `*/*` or a missing Accept header for legacy POSTs. A successful batch stays an array even with one reply. Notifications can return an empty 202. Check the status before reading JSON. Modern requests still need matching protocol headers and a valid envelope. Use the default for progress updates.

### Read and change a tool result

In 0.1.1, add `access: ['input', 'result']` to a [middleware layer](./docs/plugins.md#read-arguments-and-change-a-result). In `handle(ctx, next)`, read the validated `ctx.input` before `await next()` and the successful `ctx.result` afterwards. Add `mapResult(value) { return { total: value } }` to turn `42` into `{ total: 42 }`. Without a mapper the result passes through unchanged.

Only opt into [verified user data and HTTP headers](./docs/plugins.md#read-a-verified-user-and-the-http-request) in trusted layers. Keep credentials out of logs.

### Optional extensions

Use [middleware](./docs/plugins.md) for tracing or rejection and [execution limits](./docs/guide.md#execution-limits) to bound work. For a Fetch-only runtime see the [Edge entry](./docs/edge.md). Check the [0.1.x compatibility matrix](./docs/upgrade.md#compatibility-matrix) before adopting a new runtime.

## Results and errors

Local calls return the final value after middleware or reject. Over MCP, JSON objects produce both text and `structuredContent`. Arrays use `{ items: [...] }`. Scalars produce text and `undefined` produces empty content. Validation reports field errors. Execution and serialization failures hide internal details.

## For coding agents and CI

Install [MCP Test Lab](https://github.com/cute-baobao/mcp-test-lab) as a development dependency. Run these commands beside `mcp.ts`.

```sh
npm install -D mcp-test-lab@^2.1.2
npx --no-install @redbao/better-mcp inspect
npx --no-install @redbao/better-mcp call add --args '{"a":24,"b":18}'
npx --no-install @redbao/better-mcp snapshot > before.json
npx --no-install @redbao/better-mcp diff before.json
```

For a new project, `npx --no-install @redbao/better-mcp init` creates tools, cases and agent instructions. Use `agent-init` for instructions alone. Run `npx --no-install @redbao/better-mcp cases` to replay the starter tests. Use `npm ci --omit=dev` in production.

### Install the Agent Skill (optional)

Run this from your project root to install the [skill](./.agents/skills/better-mcp/SKILL.md).

```sh
npx skills add cute-baobao/better-mcp --skill better-mcp
```

## Development

In the checkout run `npm ci`, `npm test` and `npm run --silent test:lab`. Run `npm run bench` for all six in-process paths and three HTTP scenarios. See [how to compare tags and check 128 MiB capacity](./docs/bench.md). Explore [the seven workloads](./docs/comparison.md) and [individual rounds](./docs/benchmarks/0.1.0.json).

The bilingual [VitePress site](https://cute-baobao.github.io/better-mcp/) has its own dependencies. From the repository root, use pnpm 11.7.0 to preview the site at the printed URL under `/better-mcp/`.

```sh
pnpm --dir docs/site install --frozen-lockfile --ignore-scripts
npm run docs:build
pnpm --dir docs/site preview
```

Follow the [release instructions](./RELEASING.md) for CI and npm verification.
