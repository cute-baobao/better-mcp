# Write a plugin

[Guide](./guide.md) · [简体中文](./plugins.zh-CN.md) · [Authentication](../examples/auth/README.md)

Choose the extension point by what it can trust. A web adapter handles a route. An authentication plugin verifies the caller. Middleware runs only for authorized calls with valid arguments.

## Reject a write before execution

Save the example as `maintenance.ts` in an ESM project with the package installed. Run `node maintenance.ts`. It accepts the first write, enables maintenance mode, and rejects the second. The final revision and write count must both be 1.

```ts
import { defineMcp, defineMiddleware, ToolError } from '@redbao/better-mcp'

function maintenance(blocked: () => boolean) {
  return defineMiddleware({
    extend: ({ invocationId }) => ({ requestId: invocationId }),
    async handle({ signal }, next) {
      signal.throwIfAborted()
      if (blocked()) return
      await next()
    },
  })
}

let offline = false
let writes = 0
const mcp = defineMcp({
  name: 'example',
  middleware: [maintenance(() => offline)],
  tools: {
    save: {
      execute: (_, ctx) => ({ requestId: ctx.requestId, revision: ++writes }),
    },
  },
})

try {
  const saved = await mcp.call('save')
  offline = true
  try {
    await mcp.call('save')
    throw new Error('Expected rejection')
  } catch (error) {
    if (!(error instanceof ToolError) || error.code !== 'TOOL_REJECTED') throw error
    console.log(JSON.stringify({ revision: saved.revision, writes, code: error.code }))
  }
} finally {
  await mcp.close()
}
```

The global list goes before `tools` for inference. Move the same plugin to `save.middleware` to intercept only that tool. Returning without `next()` fails the call with `TOOL_REJECTED`. Use `await next()` exactly once for an accepted request. A second invocation throws. Do cleanup in `finally`. A failure after a successful write cannot reverse the side effect.

## Context and lifecycle

1. Authentication, scopes and input parsing run before admission. A tool's concurrency slot and deadline cover context construction, middleware and execution.
2. `extend` returns a plain object for this invocation. The executor sees its inferred fields. Later layers see them in `locals`. Use distinct field names. Duplicate fields fail and `user`, `scopes`, `request` and `signal` cannot be replaced.
3. Global handlers wrap tool handlers. They unwind in reverse order. Propagate `signal` to cancellable I/O. A timeout ends the wait while unfinished work keeps its slot.
4. Output checks run after the chain. Do not retry a write solely because a downstream client timed out or the result exceeded its limit.

The metadata snapshot is shallow. Keep secrets and mutable user data out of shared closures and `locals`. The optional [built-ins](../examples/middleware.ts) supply a fresh trace ID, completion events and a fixed window per limiter instance. An audit sink is awaited and failures are ignored. Bound its duration. Use a durable store for mandatory audit logs and a shared store for distributed quotas.

## Authentication plugins

Use [Better Auth sessions or MCP OAuth](../examples/auth/README.md) when available. For a custom credential verifier, wrap it with `defineAuth`, `apiKey` or `bearer` from `@redbao/better-mcp/auth`. Return `null` for invalid credentials. Derive `user` and `scopes` from verified server data. Enforce record ownership in the tool. Protected definitions expose only HTTP. Keep tokens out of diagnostics, results and snapshots.

## Test and distribute

- Test success, rejection, exceptions, cancellation and two concurrent identities. Count writes. Denied calls must have no business effect. Check anonymous 401 and insufficient scopes 403 via direct HTTP calls.
- In the checkout run `npm run example:middleware` and `npm run test:auth`. Review [middleware tests](../test/middleware.test.ts) and [upgrade checks](./upgrade.md).
- Publish a factory as an ESM export. Use `@redbao/better-mcp` as a peer dependency within the compatible 0.1.x range. Import vendor SDKs only in the optional plugin. Edge plugins need a separate [runtime check](./edge.md).
