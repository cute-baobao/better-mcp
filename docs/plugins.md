# Write tool middleware

[Guide](./guide.md) · [简体中文](./plugins.zh-CN.md) · [Authentication](../examples/auth/README.md)

To log every tool call or pause writes during maintenance, write a middleware object and register it in a `middleware` array. Start with `handle(ctx, next)`. Add `extend(ctx)` when you want to pass extra fields to a tool.

## Log a ping call

Follow the [installation steps](./quick-start.md#install) with Node.js 22.18 or later. Save this as `log.ts` and run `node log.ts`. It calls the tool locally without starting an HTTP server.

```ts
// log.ts
import { defineMcp, defineMiddleware } from '@redbao/better-mcp'

const log = defineMiddleware({
  async handle(ctx, next) {
    console.error('before', ctx.tool)
    await next()
    console.error('after', ctx.tool)
  },
})

const mcp = defineMcp({
  name: 'hello',
  middleware: [log],
  tools: { ping: () => 'pong' },
})

console.log(await mcp.call('ping'))
await mcp.close()
```

`defineMiddleware` preserves the TypeScript types. The line `middleware: [log]` registers the middleware. Remove that line and you will only see `pong`. Keep it and the terminal prints three lines.

```text
before ping
after ping
pong
```

1. When `handle` starts, `ctx.tool` contains the name of the current tool, `'ping'`.
2. `await next()` starts the next layer and waits for it. With just one middleware, `ping` runs now and produces `'pong'`.
3. When the tool succeeds, `handle` resumes and prints `after ping`. Once the middleware finishes, the caller receives `'pong'` from `mcp.call`.

**`next()` returns `Promise<void>`.** Writing `const result = await next()` gives you `undefined`. On failure, execution skips the remaining statements in the block. Use `finally` for cleanup that must always run. The example logs to `console.error` so you can reuse the middleware over stdio, where stdout is reserved for MCP messages.

## What is in ctx

Both `handle` and `extend` receive a `MiddlewareContext`. Here are all six fields for the local call above.

| Field | Type | Value or use |
| --- | --- | --- |
| `ctx.tool` | `string` | The tool name, `'ping'` |
| `ctx.invocationId` | `string` | A fresh UUID shared by all layers of this call. It is independent of the JSON-RPC request ID |
| `ctx.signal` | `AbortSignal` | `aborted` starts as `false`. Pass it to cancellable work such as `fetch(url, { signal: ctx.signal })` |
| `ctx.authenticated` | `boolean` | `false` here. HTTP calls verified through the server's `auth` plugin get `true` |
| `ctx.scopes` | `readonly string[]` | `[]` here. For a verified caller these are the granted permissions, such as `['notes:read']` |
| `ctx.locals` | `Readonly<Record<string, unknown>>` | `{}` here. The application's `context` and any `extend` hooks that have run can supply fields for this call |

**Where are the arguments and result?** Middleware has no `ctx.input`, `ctx.result`, `ctx.request` or `ctx.user`. For decisions based on validated arguments, read `input` in the tool's `execute(input, ctx)`. To work with the result, handle it before returning from `execute` or await `mcp.call` in the local caller.

## Pass data to a tool

Suppose `greet` should respond in the caller's preferred language. The application selects a language in `context`. The middleware adds a greeting in `extend`. The tool combines the greeting with a name.

Run `npm install zod@4`, save this standalone example as `greet.ts` and run `node greet.ts`.

```ts
// greet.ts
import { defineMcp, defineMiddleware } from '@redbao/better-mcp'
import { z } from 'zod'

const translate = defineMiddleware({
  extend(ctx) {
    return { greeting: ctx.locals.locale === 'zh' ? '你好' : 'Hello' }
  },
  async handle(ctx, next) {
    console.error(ctx.tool, ctx.locals.locale, ctx.locals.greeting)
    await next()
  },
})

const mcp = defineMcp({
  name: 'hello',
  context: ({ request }) => ({
    locale: request?.headers.get('x-locale') === 'zh' ? 'zh' : 'en',
  }),
  middleware: [translate],
  tools: {
    greet: {
      input: { name: z.string() },
      execute: ({ name }, ctx) => `${ctx.greeting} ${name}`,
    },
  },
})

console.log(await mcp.call('greet', { name: 'Ada' }))
await mcp.close()
```

A local call has no request headers. It prints `greet en Hello` followed by `Hello Ada`. Call the same tool over HTTP with `x-locale: zh` and it returns `你好 Ada`.

| Stage | Expression | Local call | HTTP with `x-locale: zh` |
| --- | --- | --- | --- |
| `context` | `request?.headers.get('x-locale')` | `undefined` | `'zh'` |
| `extend` | `ctx.locals.locale` | `'en'` | `'zh'` |
| `handle` | `ctx.locals.greeting` | `'Hello'` | `'你好'` |
| `execute` | `ctx.greeting` | `'Hello'` | `'你好'` |
| Caller | Tool result | `Hello Ada` | `你好 Ada` |

<details>
<summary>Try the HTTP header with curl</summary>

Replace the last two lines of `greet.ts` with `await mcp.listen(3000)`. Run `node greet.ts` and send this request from another terminal.

```sh
curl -fsS http://127.0.0.1:3000/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -H 'x-locale: zh' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"greet","arguments":{"name":"Ada"}}}'
```

The server logs `greet zh 你好`. In the SSE response, `result.content[0].text` is `你好 Ada`. Press `Ctrl+C` to stop the server.

</details>

**The same field has two access paths.** Read `ctx.locals.greeting` in middleware and `ctx.greeting` in the tool. The two callbacks receive different context types. If the tool needs the invocation ID, use the built-in `trace()` to add `ctx.traceId`.

- `context` runs once per admitted call. Local and stdio calls have no `request`. HTTP headers can express a language preference. Use verified data for identity and permissions.
- Within one layer, `extend` runs before `handle`. An `extend`-only layer advances automatically. It can return a plain object or a promise of one. Each `locals` snapshot is shallowly frozen. Additions in an inner layer do not appear in an outer layer's earlier snapshot.
- Values in `locals` are typed as `unknown`. Check their types or compare their values before use. Put `context` and global `middleware` before `tools` in `defineMcp` so inline `execute` handlers infer the added fields.
- Duplicate application field names throw. The framework ignores attempts by `extend` to overwrite `signal`, `request`, `user` or `scopes`. Keep tokens, cookies, raw requests and full user objects out of `locals` and logs.

## Reject a write before execution

A top-level `middleware` list applies to every tool. Here we register `guard` only on `save.middleware` so `ping` stays available during maintenance.

Inside `handle`, **call `await next()` once to continue, or `return` early to reject the call**. This example uses a counter in place of a database. Save it as `maintenance.ts` and run `node maintenance.ts`.

```ts
// maintenance.ts
import { defineMcp, defineMiddleware, ToolError } from '@redbao/better-mcp'

let readOnly = false
let writes = 0
const guard = defineMiddleware({
  async handle(_, next) {
    if (readOnly) return
    await next()
  },
})

const mcp = defineMcp({
  name: 'notes',
  tools: {
    save: {
      middleware: [guard],
      execute: () => ({ revision: ++writes }),
    },
    ping: () => 'pong',
  },
})

const saved = await mcp.call('save')
readOnly = true
try {
  await mcp.call('save')
} catch (error) {
  if (!(error instanceof ToolError) || error.code !== 'TOOL_REJECTED') throw error
  console.log(JSON.stringify({ revision: saved.revision, writes, code: error.code }))
} finally {
  await mcp.close()
}
```

```json
{"revision":1,"writes":1,"code":"TOOL_REJECTED"}
```

The first call writes once. On the second call, `guard` returns early. The framework rejects the call with `TOOL_REJECTED` and skips `execute`. The `_` parameter is the unused `ctx`. Calling `next()` twice or after `handle` finishes throws.

## Context and lifecycle

A call passes authentication, scope, input and concurrency checks before context creation. With a global `log` and a `guard` on `save`, a successful call follows this order.

```text
context → enter log → enter guard → save.execute → exit guard → exit log
```

- `tools/list`, invalid inputs, failed authentication, insufficient scopes and `TOOL_BUSY` skip tool middleware. Use your web framework's route middleware to observe those HTTP requests.
- A [tool timeout](./guide.md#execution-limits) covers `context`, middleware and execution. Work that continues after the caller times out keeps its slot until it settles.
- Output checks run after middleware finishes. Errors, timeouts and `RESULT_TOO_LARGE` cannot undo a write. Check the state of the write before retrying.

## Use a built-in plugin

Import the functions you need from `@redbao/better-mcp/middleware`. Put each returned object in the same `middleware` array as your own layers.

| Usage | Effect |
| --- | --- |
| `trace()` | Exposes the current `invocationId` to the tool as `ctx.traceId` |
| `audit(event => console.error(event))` | Records the tool, invocation ID, authenticated flag, elapsed time and outcome. Place it before `guard` to observe calls that `guard` rejects |
| `rateLimit({ limit: 10, windowMs: 60000 })` | Allows 10 calls per fixed window. All tools and callers using the same plugin instance share that quota |

Run `npm run example:middleware` in the checkout to try the [complete example](../examples/middleware.ts). `audit` waits for its sink and ignores sink errors. Bound the time it can take. Use durable storage for mandatory audit logs and a shared store for cross-process quotas.

## Authentication plugins

To verify a caller, start with [Better Auth sessions or MCP OAuth](../examples/auth/README.md). To connect an existing verifier, use `defineAuth`, `apiKey` or `bearer` from `@redbao/better-mcp/auth`. Return `null` for invalid credentials.

If the auth plugin has verified `user.teamId`, set `context: ({ user }) => ({ teamId: user.teamId })`. Middleware reads `ctx.locals.teamId`. The tool can access both `ctx.teamId` and `ctx.user`. Declare required permissions with tool `scopes` and check ownership of individual records in `execute`. Servers configured with `auth` only support HTTP.

## Test and distribute

To reuse the logger, put the `defineMiddleware` import and `export const log = defineMiddleware(...)` in `plugins/log.ts`. In your server, use `import { log } from './plugins/log.ts'` and keep `middleware: [log]`. Leave server creation and the test call in the server file so importing the plugin never runs `ping`.

- Run `npm run test:auth` in the checkout. See the [middleware tests](../test/middleware.test.ts) and [upgrade checks](./upgrade.md). Cover success, rejection, exceptions, cancellation and concurrent calls from different identities.
- Call a protected tool directly over HTTP. Verify anonymous requests receive 401, insufficient scopes give 403 and neither causes a write.
- To share a plugin, export an ESM factory returning `defineMiddleware(...)`. Use `@redbao/better-mcp` as a peer dependency within the compatible 0.1.x range. Load vendor SDKs only in the optional plugin. Edge plugins need a separate [runtime check](./edge.md).
