# Upgrade to 0.1.1

[简体中文](./upgrade.zh-CN.md) · [API inventory](./api-0.1.json) · [Changelog](../CHANGELOG.md) · [Plugins](./plugins.md)

Keep existing Node imports, framework routes and tool names. Upgrade the package first, then enable optional limits, middleware or Edge separately. [View the package on npm](https://www.npmjs.com/package/@redbao/better-mcp).

## Rehearse the upgrade

Use an isolated copy with Node 22.18+, ESM, strict TypeScript and Zod 4. Retain the previous lockfile and archive. Install `mcp-test-lab@^2.1.2` as a development dependency. Inspect and review the case file before execution. Only import trusted entries. The CLI executes module top-level code.

Run these commands beside `mcp.ts`. Use a fresh snapshot path. To rehearse with a verified local archive, replace the package specifier in the install command with `./redbao-better-mcp-0.1.1.tgz`.

```sh
npx --no-install @redbao/better-mcp snapshot > before.json
npm install --ignore-scripts @redbao/better-mcp@0.1.1
npx --no-install @redbao/better-mcp --version
npx --no-install @redbao/better-mcp doctor
npx --no-install @redbao/better-mcp diff before.json
npx --no-install @redbao/better-mcp cases
```

Check `result.version`, compile your project and run its existing tests. Expect empty `added`, `removed` and `changed` arrays. Compare each identity separately. For protected definitions, use `--url` on an isolated HTTP endpoint with credentials supplied by the environment. Use direct denied cases to check 401, 403 and zero writes. Run a granted case once, then revoke access and repeat the denial. In a rollback restore the previous package and lockfile, reinstall with `npm ci`, and rerun the same suite. Rolling back code cannot undo business writes.

## From 0.1.0

Existing `handle` and `extend` hooks keep the same default fields. `next()` still returns `Promise<void>`. If you used `access` or `mapResult` for custom metadata on a middleware object, move those fields before upgrading.

Opt into [parsed inputs and result snapshots](./plugins.md#read-arguments-and-change-a-result) per layer. The selected data must support `structuredClone`. Use `mapResult` only if you intend to change a successful return value. Recheck local types, HTTP and stdio results, and output limits after adding a mapper. A failing mapper cannot undo an earlier write.

## Changes since 0.0.4

| Area | Classification and action |
| --- | --- |
| Public exports | All 14 existing code entries and `package.json` remain. New entries are `/middleware` and `/edge`. The root adds `defineMiddleware` and the `ToolError` class. New types include `Middleware`, `MiddlewareContext`, `Next`, `ToolErrorCode` and `ToolOutput`. |
| TypeScript | The definitions share declarations through `contract.d.ts`. Existing argument order remains valid. New generic parameters have defaults. Import through package exports. Private `dist/*` paths can move. |
| HTTP | On abort or shutdown a pending ordinary JSON response can now finish with empty 499. Check status before decoding. SSE closes and late results are dropped. Oversized bodies still return 413 and are released. Keep handling empty 202 notifications and arrays for batches with one reply. |
| Tools | `timeout`, `concurrency`, `output` and `middleware` are optional. These previously unused keys are now interpreted by the library. Move custom metadata using those names to a separate application object. See [limits](./guide.md#execution-limits). |
| Errors | Local calls expose `ToolError.code`. Protocol tools return `isError: true` plus the code as text. `TOOL_TIMEOUT` ends the wait, `TOOL_BUSY` means no free slot, `TOOL_REJECTED` means a middleware refusal and `RESULT_TOO_LARGE` means the result exceeded the budget. Check write status before retrying. |
| CLI | All 8 prior commands and the executable `better-mcp` remain. `doctor`, `validate`, `explain`, `export` and `generate cases` are additive. The [diagnostics guide](./guide.md#diagnostics-and-case-drafts) describes the JSON fields. Draft generation requires human review. |
| 0.0.9 to 0.1.0 | No further public API or runtime changes. The 0.1.0 rehearsal checks every packed JavaScript and declaration file against 0.0.9. |

An application that used `output` for its own display metadata can move that value out of the definition.

```ts
import { defineMcp } from '@redbao/better-mcp'

const display = { save: { output: 'compact' } }
const mcp = defineMcp({
  name: 'notes',
  tools: {
    save: { execute: () => ({ saved: true, view: display.save.output }) },
  },
})
console.log(await mcp.call('save'))
await mcp.close()
```

## Compatibility policy for 0.1.x

Patch releases preserve documented imports, optional defaults, typed call signatures, supported transports and authorization rules. CLI stdout stays a single JSON document with `command`, `ok` and `kind` plus command-specific `result` or `error`. Exit 0 indicates success, 1 a failed operation or check, and 2 invalid input or setup. Diagnostic entries keep `code`, `severity`, `location` and `fix`. Match codes, tolerate additional fields and ignore object key order. Human messages, generated sample values, private files and benchmark JSON can evolve.

Deprecations first appear in the changelog and migration guide with a replacement. Keep the old form through 0.1.x. Schedule incompatible changes for 0.2.0 or later. Security fixes may reject previously unsafe input and must document the affected behavior. Experimental runtime integrations may change with release notes.

## Compatibility matrix

| Target | Evidence and boundary |
| --- | --- |
| Node 22.18.0, 24.x, 26.x | Supported. Local calls, HTTP, stdio, CLI, Test Lab 2.1.2 and strict types. Protected tools require HTTP. |
| Hono 4/5, Express 5, Fastify 5, Koa 3, Node HTTP | Route tests with actual frameworks. [Mounting examples](./guide.md#framework-adapters). |
| Next.js and Nuxt | Fetch handler tests for Next.js and H3 1.15.11 tests for Nuxt. Full deployments and H3 2.x are unverified. |
| Better Auth 1.7.32 | Isolated sessions and OAuth on Node. Other provider adapters use local fixtures. |
| Local workerd 2026-12-29 | Supported Fetch surface with compatibility date 2026-12-01. Use a timeout because client abort may not propagate. |
| Bun, Deno, Vercel Edge VM | Experimental. See the [runtime matrix](./edge.md). No hosted validation. |

## Maintainer checks

`npm run test:api` compares the built package with the tracked inventory. [Upgrade checks](../scripts/check-upgrade.ts) use the original 0.0.4 examples, perform in-place replacements in three temporary consumers and run both quick starts and plugin examples. Use [release instructions](../RELEASING.md) for the exact commands. Run `npm run docs:build` to build and validate both languages.
