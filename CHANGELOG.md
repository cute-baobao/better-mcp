# Changelog

[简体中文](./docs/changelog.zh-CN.md) · [Upgrade](./docs/upgrade.md) · [Roadmap](./docs/roadmap.md)

## 0.1.1

- Read validated arguments before execution and a copy of the successful result after `await next()`. Each layer opts in separately with [`access`](./docs/plugins.md#what-is-in-ctx). Verified user data and HTTP request headers are also opt-in.
- Use [`mapResult(value, ctx)`](./docs/plugins.md#read-arguments-and-change-a-result) to transform a successful result before output limits and serialization. Local TypeScript calls infer the mapped type. Existing handlers keep `next(): Promise<void>`.
- Run five examples in both plugin guides, including a calculator and an authenticated HTTP call. The package tests compile and run them against the packed library.

## 0.1.0

[0.1.0 on npm](https://www.npmjs.com/package/@redbao/better-mcp/v/0.1.0) · [Release checks](https://github.com/cute-baobao/better-mcp/actions/runs/52971286356) · [Performance comparison](./docs/comparison.md)

- Define the [0.1.x compatibility policy and upgrade path](docs/upgrade.md). All 0.0.4 public entries remain. Applications using the new option names for custom metadata should move those values out of tool definitions. Runtime and declaration files remain unchanged from 0.0.9.
- Track the [public API](docs/api-0.1.json) in CI. Rehearse local, Hono + Better Auth and stdio upgrades from 0.0.4 against the packed archive. Tag pushes upload an upgrade report and an HTTP benchmark trend.
- Build a bilingual documentation site with checked links, [plugin examples](docs/plugins.md), [paired measurements](docs/bench.md) and runtime support levels. The site is available as a CI artifact.

## 0.0.9

- Add the Fetch-only `@redbao/better-mcp/edge` subpath. The main entry keeps its Node features and the two entries share the same HTTP service.
- Verify the installed archive on workerd without Node compatibility. Test Bun, Deno and Vercel Edge VM separately as experimental targets. See [runtime support and cancellation limits](docs/edge.md).

## 0.0.8

- Add `doctor`, `validate`, `explain`, `export` and `generate cases` to the CLI. Existing commands and exit codes stay available. Local validation imports trusted code in a child and returns structured diagnostics.
- Use discovery with the current identity to read tools and generate drafts without invoking business logic. Draft writes are exclusive. Review placeholders, effects and assertions before Test Lab replay. See the [agent guide](docs/guide.md#diagnostics-and-case-drafts).

## 0.0.7

- Wrap validated calls with global and per-tool middleware. Keep verified identity, signal and request separate from inferred extensions. A short circuit returns `TOOL_REJECTED`. A repeated `next()` never replays business work.
- Add optional tracing, best-effort audit events and process-local fixed windows in `@redbao/better-mcp/middleware`. No extra dependencies or migration are required. See the [middleware example](examples/middleware.ts).

## 0.0.6

- Add opt-in tool timeouts (milliseconds), per-instance concurrency and UTF-8 result limits with optional text summaries. Existing tools keep the same defaults.
- Use stable `ToolError` codes on local calls and text errors on HTTP and stdio. Timed-out tasks hold their slot until they actually exit. See [execution limits](docs/guide.md#execution-limits).

## 0.0.5

- Ordinary JSON calls settle with an empty 499 on client abort or shutdown. SSE closes and late tool values are discarded. Pass the tool signal downstream to cancel underlying work.
- Reject uploads over 4 MiB with 413 and release the source. Node keeps the socket available to deliver the response.
- Compare protocol behavior with the SDK, including scope failures and execution counts. Retain single-reply batch arrays and avoid exposing raw validation inputs.
- Add `npm run bench` for all six in-process measurements, three independent HTTP scenarios, optional baseline comparison and a 128 MiB container check. See the [benchmark guide](docs/guide.md).

## 0.0.4

- Reuse compiled tools, support pre-parsed JSON, defer loading the server SDK and verify application bundles.
