# API reference

[简体中文](./api.zh-CN.md) · [Quick start](./quick-start.md) · [Guide](./guide.md)

Use `defineMcp` to create a server and `defineTool` to share a tool between modules. The methods available on the returned instance depend on the entry point and authentication.

| Entry point | Methods |
| --- | --- |
| `@redbao/better-mcp` without `auth` | `call`, `fetch`, `fetchParsed`, `listen`, `stdio`, `close` |
| `@redbao/better-mcp` with `auth` | `fetch`, `fetchParsed`, `listen`, `close` |
| [`@redbao/better-mcp/edge`](./edge.md) | `fetch`, `fetchParsed`, `close` |

## defineMcp

`defineMcp(config)` checks the configuration and registers the tools immediately. You choose when to start a transport. Save this example as `hello.ts` to try the instance methods below.

```ts
import { defineMcp } from '@redbao/better-mcp'

export const mcp = defineMcp({
  name: 'hello',
  tools: { ping: () => 'pong' },
})
```

| Option | Behavior |
| --- | --- |
| `name` | Required non-empty server name. |
| `tools` | Required object. Each key is a public tool name. Use a function for a tool without arguments. |
| `version` | Server version sent to clients. Defaults to `'0.0.1'`. |
| `context` | Builds fields for each validated call. Put it before `tools` so inline handlers infer the fields. |
| `middleware` | Server-wide layers run before tool-specific layers. See [middleware](./plugins.md). |
| `auth` | Verifies the HTTP request before discovery or execution. See [authentication](../examples/auth/README.md). |
| `http.responseMode` | Defaults to `'auto'`. Choose `'json'` for legacy JSON clients that can skip intermediate notifications. |

## defineTool

`defineTool(spec)` preserves the types of a reusable definition. Set the public name with the key in `tools`. Use 1–128 ASCII letters, digits, underscores, dots or hyphens. Names from `Object.prototype`, such as `constructor`, are reserved.

In this standalone example the caller supplies a string, Zod converts it to a number and TypeScript infers the result as `{ doubled: number }`.

Run `npm install zod@4` and save the example as `double.ts`.

```ts
import { defineMcp, defineTool } from '@redbao/better-mcp'
import { z } from 'zod'

const double = defineTool({
  input: { value: z.string().regex(/^\d+$/).transform(Number) },
  execute: ({ value }) => ({ doubled: value * 2 }),
})

const mcp = defineMcp({ name: 'math', tools: { double } })
const result = await mcp.call('double', { value: '21' })
console.log(result.doubled) // 42
await mcp.close()
```

| Field | Behavior |
| --- | --- |
| `execute(input, ctx)` | Required. Receives parsed input and an abort signal in `ctx.signal`. Only HTTP calls have `ctx.request`. May return a promise. |
| `input` | A Zod field map rejects unknown keys. A Zod object keeps its own policy. Discovery describes the input before transforms. |
| `description`, `annotations` | Explain the tool to clients. Annotations are hints and grant no permissions. |
| `scopes` | Requires `auth`. The caller needs every listed scope to discover or run the tool. |
| `middleware` | Layers specific to this tool. |
| `timeout` | Positive integer in milliseconds. Starts after input validation and includes context setup. |
| `concurrency` | Maximum active calls to this tool on one instance. Timed-out work holds its slot until it settles. |
| `output` | Requires `maxBytes` for the UTF-8 tool result. Optional `text` replaces the text block while preserving structured data. |

## defineMiddleware

`defineMiddleware({ access, extend, handle, mapResult })` preserves the middleware’s type. Provide at least one callback. `access` is optional. Register the returned object in the server's `middleware` array or in a single tool's `middleware` array.

| Callback | When to use it |
| --- | --- |
| `handle(ctx, next)` | Call `await next()` once to run and wait for the next layer, or return early to reject with `TOOL_REJECTED`. The type of `next` is `() => Promise<void>`. |
| `extend(ctx)` | Return a plain object or a promise of one. The current `handle` and later middleware read its fields in `ctx.locals`. Tools read them directly on `ctx`. |
| `mapResult(value, ctx)` | Return the new success value or a promise for it. Runs after this layer’s `handle`, from inner to outer, before output limits and encoding. Even `undefined` replaces the value. Return `value` to keep it. |

`MiddlewareContext` always provides `tool`, `invocationId`, `signal`, `authenticated`, `scopes` and `locals`. Each layer can opt into [additional fields](./plugins.md#what-is-in-ctx).

- `access: ['input', 'result']` exposes validated arguments in `ctx.input` and the downstream result in `handle` as `ctx.result` after `await next()` succeeds. [Read arguments and change a result](./plugins.md#read-arguments-and-change-a-result) shows a full example.
- `access: ['user', 'request']` exposes the [verified user and HTTP request](./plugins.md#read-a-verified-user-and-the-http-request) when available. The request has independent headers and no body. Keep credentials out of logs.
- Input, user and result snapshots use `structuredClone`. `mapResult` takes the successful value directly as `unknown`, even without `access`. Narrow it before use. Failures skip subsequent mappers.

## mcp.call

`await mcp.call(name, input?)` validates the input locally and returns the final JavaScript value after any `mapResult` callbacks. TypeScript checks the name and arguments and infers the outermost mapper’s return type. Omit the input when the tool accepts an empty object. With `output` configured, the result must also pass the serialization and size checks.

```ts
import { mcp } from './hello.ts'

console.log(await mcp.call('ping')) // pong
await mcp.close()
```

## mcp.fetch

`mcp.fetch(request)` returns a `Promise<Response>`. Mount it directly on a POST route. For example, a framework with named HTTP handlers can use this route module.

```ts
import { mcp } from './hello.ts'

export const POST = mcp.fetch
```

If your web framework's route middleware has already read the JSON body, use `mcp.fetchParsed(request, parsedBody)` with the original request. Both methods enforce the same origin, authentication and 4 MiB request size checks.

For a legacy call in default mode, send `Content-Type: application/json` and `Accept: application/json, text/event-stream`. A successful call returns an SSE stream. Check the response content type before decoding it. A notification can return HTTP 202 with an empty body.

## mcp.listen

`await mcp.listen(port)` serves `/mcp` on `127.0.0.1`. Pass `0` for an available port. Read `mcp.url` after startup completes. The [quick start](./quick-start.md) uses port 3000.

```ts
import { mcp } from './hello.ts'

await mcp.listen(0)
console.error(mcp.url)
```

## mcp.stdio

`await mcp.stdio()` connects the instance to standard input and output. Run this entry file through a client that launches a child process. Reserve stdout for MCP messages and send logs to stderr.

```ts
import { mcp } from './hello.ts'

await mcp.stdio()
```

## mcp.close

`await mcp.close()` signals cancellation, closes the instance's transports and clears `mcp.url`. Repeated calls are safe. Close a shared instance at shutdown and create a new one to restart.

## Errors

| Where | What to check |
| --- | --- |
| Registration | `defineMcp` throws synchronously for invalid tool names, unsupported input schemas or scopes without authentication. |
| Local call | The promise rejects. Catch `ToolError` and inspect `error.code` for controlled failures. Other exceptions retain their original details. |
| HTTP | Check the HTTP status first. Missing credentials can return 401 and insufficient scopes can return 403. |
| MCP response | Check JSON-RPC `error` for protocol failures such as an unknown tool. Check `result.isError` for tool failures even on HTTP 200. |

Controlled failures use `TOOL_BUSY`, `TOOL_TIMEOUT`, `RESULT_TOO_LARGE` or `TOOL_REJECTED`. MCP clients receive the code in the error text. Unexpected execution failures return a generic message. Successful object results include text and `structuredContent`. Arrays appear under `structuredContent.items`.
