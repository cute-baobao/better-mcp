---
name: better-mcp
description: Define, mount and verify TypeScript MCP tools built with better-mcp. Use for defineMcp, defineTool, framework routes and MCP Test Lab contract checks in a project that uses this library.
---

# Building tools with better-mcp

Find the definition module and existing test command. In the framework checkout use
`npm run --silent mcp --` as the prefix after building. In an application use
`npx --no-install @redbao/better-mcp`. Checks use the optional `mcp-test-lab` dev dependency
and print one JSON document.

## Define the public contract

- Export a named `mcp` or a default server from a trusted ESM entry. The CLI imports it,
  so keep listeners, stdio startup and other top-level effects in separate files.
- Define each public name once as a key of `tools`. Use `defineTool` for a standalone
  definition. Inline tools can infer custom app context.
- Put `context` before `tools`. Validate raw input with Zod 4. Exercise defaults and
  transforms with raw values. On servers without auth, use `mcp.call` to inspect exceptions.
- For Hono use `app.all('/mcp', toHonoHandler(mcp))` from `@redbao/better-mcp/hono`.

## Tool middleware

Use `defineMiddleware` per tool or globally. In 0.1.1+ declare only the fields a layer
needs in `access`. Read parsed `ctx.input` before `await next()` and the successful
`ctx.result` snapshot afterwards. `next()` still resolves to void. Use `mapResult(value, ctx)`
to replace a successful value. Return the original value to keep it. Check the final
local and wire result and a failed call. Only request `user` or `request` in trusted
layers. Keep arguments, results, identity and headers out of logs.

## Authenticated HTTP

Use `auth: betterAuth(auth)` from `@redbao/better-mcp/better-auth` for existing sessions.
Use `betterAuthOAuth` from `@redbao/better-mcp/better-auth/oauth` for MCP OAuth access
tokens. Read `examples/auth/README.md` before mounting discovery routes.
Map grants from trusted server data. Require scopes on individual tools and
check record ownership with `ctx.user`. Keep credentials out of results and logs.

Protected servers reject local calls and stdio. In this repository run
`npm run test:auth` for isolated Better Auth and MCP Test Lab checks.
In an app use `npx --no-install @redbao/better-mcp --url <endpoint> inspect` on an
authorized test endpoint. Supply `MCP_LAB_BEARER` or `MCP_LAB_HEADERS` through
the environment. Use `cases` for a direct denied call since `call` checks
discovery first. Check 401, 403, zero writes on denial and the visible tools
for each identity. Compare snapshots for the same identity.

## Diagnose and generate drafts

First verify the entry is trusted. Local checks execute its top-level code.
Run `doctor` for setup and annotation advice and `validate` for registration
errors. Read `result.importsEntry` and each diagnostic's code, location,
severity and fix. A local validation does not require MCP Test Lab. For a
protected entry use `--url` to inspect one authorized test identity.

```sh
npx --no-install @redbao/better-mcp doctor
npx --no-install @redbao/better-mcp validate
npx --no-install @redbao/better-mcp explain add
npx --no-install @redbao/better-mcp export
npx --no-install @redbao/better-mcp generate cases --tool add --out draft.json
```

These commands never call a business tool. Use a fresh output file. Check
`result.manual`, replace all `<REVIEW>` placeholders, verify the selected tools
and side effects, then add expected values. For the starter's add(1, 1),
assert `/result/content/0/text` equals `"2"`. Only replay reviewed files in an
authorized isolated project with `cases draft.json`. A reviewed `export`
document is also a valid baseline for `diff`.

## Check a change

Use `--entry path/to/mcp.ts` for a custom definition. Node must be able to import
it directly. For code requiring path aliases or a bundler use the built ESM file.

```sh
npx --no-install @redbao/better-mcp inspect
npx --no-install @redbao/better-mcp snapshot > before.json
npx --no-install @redbao/better-mcp call add --args '{"a":24,"b":18}'
npx --no-install @redbao/better-mcp cases mcp-cases.json
npx --no-install @redbao/better-mcp diff before.json
```

Use a fresh snapshot path. Inspect lists schemas without calling tools. Call only
tools whose effects are authorized. Review cases before replay since they bypass
client-side validation to test error paths. Prefer synthetic data. Use `--args -`
for JSON on stdin and avoid logging sensitive results.

For a numeric return value assert `/result/content/0/text` as a string. For an
object use `/result/structuredContent/<field>`. Expect `tool_error` for invalid
arguments and `rpc_error` for an unknown name in a case. A standalone `call`
can fail earlier with `schema_error`.

Exit 0 means the check passed. Exit 1 includes failed expectations and tool-list
changes. Inspect `kind`, `result.cases` or `result.added/removed/changed` before
updating a baseline. Exit 2 indicates invalid input or a setup problem.
