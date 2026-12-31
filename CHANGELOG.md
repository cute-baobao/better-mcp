# Changelog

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
