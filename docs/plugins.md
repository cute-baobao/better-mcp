# Write tool middleware

[Guide](./guide.md) · [简体中文](./plugins.zh-CN.md) · [Authentication](../examples/auth/README.md)

To log every tool call or pause writes during maintenance, write a middleware object and register it in a `middleware` array. Start with `handle(ctx, next)`. Add `extend(ctx)` when you want to pass extra fields to a tool. To change a tool response, jump to [reading arguments and changing a result](#read-arguments-and-change-a-result).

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

`handle`, `extend` and `mapResult` all receive a `MiddlewareContext`. Here are the six default fields for the local call above.

| Field | Type | Value or use |
| --- | --- | --- |
| `ctx.tool` | `string` | The tool name, `'ping'` |
| `ctx.invocationId` | `string` | A fresh UUID shared by all layers of this call. It is independent of the JSON-RPC request ID |
| `ctx.signal` | `AbortSignal` | `aborted` starts as `false`. Pass it to cancellable work such as `fetch(url, { signal: ctx.signal })` |
| `ctx.authenticated` | `boolean` | `false` here. HTTP calls verified through the server's `auth` plugin get `true` |
| `ctx.scopes` | `readonly string[]` | `[]` here. For a verified caller these are the granted permissions, such as `['notes:read']` |
| `ctx.locals` | `Readonly<Record<string, unknown>>` | `{}` here. The application's `context` and any `extend` hooks that have run can supply fields for this call |

Since **0.1.1**, each plugin can select additional fields through `access`. Opt in only on the layer that needs them. Existing middleware still gets the six fields above by default.

| Name in `access` | Read with | Availability |
| --- | --- | --- |
| `'input'` | `ctx.input` | A copy of the arguments after Zod validation, defaults and transforms. Available to `extend`, `handle` and `mapResult` |
| `'result'` | `ctx.result` | A copy of the downstream result in `handle` after `await next()` succeeds. It is `undefined` before then |
| `'user'` | `ctx.user` | A copy of the user verified by `auth`. Unauthenticated calls get `undefined` |
| `'request'` | `ctx.request` | A copy of the HTTP URL, method and headers. Local and stdio calls get `undefined` |

## Read arguments and change a result

Keep `add` returning a number and wrap the sum in `{ total: 42 }` in middleware. Run `npm install @redbao/better-mcp@0.1.1 zod@4`, save the example as `total.ts` and run `node total.ts`.

```ts
// total.ts
import { defineMcp, defineMiddleware } from '@redbao/better-mcp'
import { z } from 'zod'

const summarize = defineMiddleware({
  access: ['input', 'result'],
  async handle(ctx, next) {
    console.error('input', ctx.input.a, ctx.input.b)
    await next()
    console.error('result', ctx.result)
  },
  mapResult(value) {
    if (typeof value !== 'number') throw new TypeError('Expected a sum')
    return { total: value }
  },
})

const mcp = defineMcp({
  name: 'calculator',
  tools: {
    add: {
      input: { a: z.string().regex(/^\d+$/).transform(Number), b: z.number().default(18) },
      middleware: [summarize],
      execute: ({ a, b }) => a + b,
    },
  },
})

const answer = await mcp.call('add', { a: '24' })
console.log(JSON.stringify(answer))
await mcp.close()
```

```text
input 24 18
result 42
{"total":42}
```

1. **Read the arguments.** The caller supplies the string `'24'`. By the time `handle` starts, `ctx.input.a` is the number `24` and `ctx.input.b` has its default value of `18`.
2. **Read the result.** Once `await next()` completes successfully, `ctx.result` holds `42`. To observe the call without changing it, remove `mapResult` and the caller will receive the number `42`.
3. **Change the result.** After `handle` finishes, the return value of `mapResult(value, ctx)` becomes the new result. TypeScript infers `{ total: number }` for `answer`. HTTP and stdio clients also receive the mapped value.

For mapping alone, provide just `mapResult`. The framework automatically advances to the tool when there is no `handle`. The mapper receives the successful downstream value directly. `access: ['result']` is for observing a copy in `handle`. Editing that copy or returning an object from `handle` cannot replace the result.

- A mapper can be async. Use `return value` to keep a value. Each of `0`, `false`, `''`, `null` and `undefined` replaces the original result. Forgetting to return a value also gives `undefined`.
- Each layer runs `extend`, enters `handle` and runs `mapResult` on the way out. Inner mappers run first. A thrown error or a rejected call skips outer mappers. Throwing in a mapper fails the call.
- The framework copies `ctx.input`, `ctx.user` and `ctx.result` with `structuredClone`. The input and user copies are frozen at the top level. Request only the fields you need. Values that cannot be cloned, such as functions, fail a call that requests a copy. A mapper receives the downstream value directly. Return a new object to avoid mutating shared data.
- Reusable plugins handle different tools. Narrow individual input fields and results from `unknown` before using them. This example logs only synthetic numbers. In an application, allowlist safe fields and avoid logging raw arguments, results or complete users.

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
- A [tool timeout](./guide.md#execution-limits) covers `context`, middleware, execution and async `mapResult` hooks. Work that continues after the caller times out keeps its slot until it settles.
- `output.text` and `output.maxBytes` apply to the final value after all middleware finishes. Errors, timeouts and `RESULT_TOO_LARGE` cannot undo a write. Check the state of the write before retrying.

## Use a built-in plugin

Import the functions you need from `@redbao/better-mcp/middleware`. Put each returned object in the same `middleware` array as your own layers.

| Usage | Effect |
| --- | --- |
| `trace()` | Exposes the current `invocationId` to the tool as `ctx.traceId` |
| `audit(event => console.error(event))` | Records the tool, invocation ID, authenticated flag, elapsed time and outcome. Place it before `guard` to observe calls that `guard` rejects |
| `rateLimit({ limit: 10, windowMs: 60000 })` | Allows 10 calls per fixed window. All tools and callers using the same plugin instance share that quota |

Run `npm run example:middleware` in the checkout to try the [complete example](../examples/middleware.ts). `audit` waits for its sink and ignores sink errors. Bound the time it can take. Use durable storage for mandatory audit logs and a shared store for cross-process quotas.

## Read a verified user and the HTTP request

Use `access: ['user', 'request']` to read a verified team and a request header. Save this example as `identity.ts` and run `node identity.ts`. It generates a one-time credential and calls `mcp.fetch` directly. It needs no network listener or external account.

```ts
// identity.ts
import { defineMcp, defineMiddleware } from '@redbao/better-mcp'
import { bearer } from '@redbao/better-mcp/auth'

const token = crypto.randomUUID()
const publicProfile = defineMiddleware({
  access: ['user', 'request'],
  mapResult(value, ctx) {
    if (typeof value !== 'string') throw new TypeError('Expected a name')
    const zh = ctx.request?.headers.get('x-locale') === 'zh'
    return { name: value, team: ctx.user?.teamId, language: zh ? 'zh' : 'en' }
  },
})

const mcp = defineMcp({
  name: 'profiles',
  http: { responseMode: 'json' },
  auth: bearer(key => key === token
    ? { user: { name: 'Ada', teamId: 'blue' }, scopes: ['profile:read'] }
    : null),
  tools: {
    me: {
      scopes: ['profile:read'],
      middleware: [publicProfile],
      execute: (_, ctx) => ctx.user.name,
    },
  },
})

try {
  const response = await mcp.fetch(new Request('http://localhost/mcp', {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + token,
      'content-type': 'application/json',
      accept: 'application/json',
      'x-locale': 'zh',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'me' } }),
  }))
  if (!response.ok) throw new Error('HTTP ' + response.status)
  const { result } = await response.json()
  if (result?.isError || !result?.structuredContent) throw new Error('Call failed')
  console.log(JSON.stringify(result.structuredContent))
} finally {
  await mcp.close()
}
```

```json
{"name":"Ada","team":"blue","language":"zh"}
```

- Derive identity and permissions from server-side verification. The `x-locale` header only selects a display language. Check record ownership before writing.
- `ctx.request` is an independent Fetch `Request` with the URL, method, headers and a cancellation signal. The transport owns the body. Read arguments from `ctx.input` even with `fetchParsed`.
- The four optional fields are non-enumerable. Spreading `{ ...ctx }` or serializing `ctx` skips them. Reading headers explicitly can still expose credentials. Register only trusted plugins. Never log or return authorization headers, cookies or tokens.

## Authentication plugins

To verify a caller, start with [Better Auth sessions or MCP OAuth](../examples/auth/README.md). To connect an existing verifier, use `defineAuth`, `apiKey` or `bearer` from `@redbao/better-mcp/auth`. Return `null` for invalid credentials.

When other plugins need just the verified team ID, share that one field. Set `context: ({ user }) => ({ teamId: user.teamId })`. Middleware reads `ctx.locals.teamId`. The tool can access both `ctx.teamId` and `ctx.user`. Declare required permissions with tool `scopes` and check ownership of individual records in `execute`. Servers configured with `auth` only support HTTP.

## Test and distribute

To reuse the logger, put the `defineMiddleware` import and `export const log = defineMiddleware(...)` in `plugins/log.ts`. In your server, use `import { log } from './plugins/log.ts'` and keep `middleware: [log]`. Leave server creation and the test call in the server file so importing the plugin never runs `ping`.

- Run `npm run test:auth` in the checkout. See the [middleware tests](../test/middleware.test.ts) and [upgrade checks](./upgrade.md). Cover success, rejection, exceptions, cancellation and concurrent calls from different identities.
- Call a protected tool directly over HTTP. Verify anonymous requests receive 401, insufficient scopes give 403 and neither causes a write.
- To share a plugin, export an ESM factory returning `defineMiddleware(...)`. Use `@redbao/better-mcp` as a peer dependency within the compatible 0.1.x range. Load vendor SDKs only in the optional plugin. Edge plugins need a separate [runtime check](./edge.md).
