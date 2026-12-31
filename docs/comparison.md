# MCP server performance comparison

[简体中文](./comparison.zh-CN.md) · [Individual rounds](./benchmarks/0.1.0.json) · [Reproduce](../scripts/comparison/README.md) · [Release and capacity checks](./bench.md)

On a local connection, **better-mcp 0.1.0 handled 5,364 calls/s** for a tool returning a small object over SSE. The high-level MCP SDK v2 handled 2,440 calls/s in the same test. Their P95 latencies were 7.67 ms and 14.92 ms respectively.

The difference depends on the work. With a 5 ms delay, better-mcp and tmcp were about 31 calls/s apart (2.2% of the tmcp rate). When requests included a progress token, tmcp led with 3,670 calls/s and better-mcp recorded 2,853. Choose the workload closest to your tools before comparing servers.

Measured on December 31, 2026. The field, control and client jobs ran on separate Apple M1 virtual machines, each with three cores, 7 GiB, macOS ARM64 and Node 22.24.0. Cold starts and MCP Drill used Node 24.15.0. All requests used synthetic data over loopback. Compare entries within the same workload and host.

## Twelve implementations across seven workloads

The table shows successful calls per second, sorted by plain SSE throughput. We ran five rounds per combination, rotating the starting position and direction, with separate server and client processes. Each cell is a median. The field covered 81 combinations, 405 samples and **3,852,000 measured calls with zero errors**. A dash means the modern protocol path was outside this run.

| Server | SSE | Bearer | Progress | Integer | 5 ms | 16 KiB | Modern |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| better-mcp 0.1.0 | 5,364 | 3,997 | 2,853 | 4,048 | 1,410 | 2,323 | 3,504 |
| tmcp 1.20.1 | 4,067 | 3,522 | 3,670 | 3,421 | 1,380 | 1,865 | 3,152 |
| Mastra MCP 2.13.2 | 2,989 | 1,826 | 2,086 | 2,062 | 1,040 | 1,504 | 2,511 |
| TanStack AI MCP 1.5.2 | 2,853 | 2,442 | 2,947 | 2,391 | 1,170 | 1,565 | 2,393 |
| Vercel mcp-handler 2.6.0 | 2,743 | 2,016 | 2,553 | 2,497 | 1,189 | 1,657 | 2,609 |
| Hono MCP 0.4.5 | 2,692 | 2,182 | 2,600 | 2,387 | 1,270 | 1,340 | — |
| Prefect FastMCP TS 1.21.0 | 2,587 | 2,331 | 2,301 | 2,260 | 1,140 | 1,320 | 2,279 |
| Lovable MCP JS 3.8.0 | 2,477 | 2,209 | 1,684 | 1,976 | 918 | 1,293 | 1,976 |
| MCP SDK v2 2.6.0 | 2,440 | 2,552 | 2,454 | 2,581 | 1,106 | 1,540 | 2,552 |
| mcp-use 2.15.0 | 2,421 | 1,802 | 2,115 | 2,321 | 1,026 | 1,456 | 2,448 |
| MCP SDK v1 1.32.3 | 2,045 | 2,003 | 2,140 | 2,306 | 1,067 | 1,286 | — |
| FastMCP TS 4.33.1 | 1,799 | 1,505 | 1,641 | 1,676 | 955 | 1,158 | — |

- We registered ten tools and repeatedly called `read0` with 16 requests in flight. Plain SSE, synthetic Bearer verification, progress tokens, integer input and modern MCP used 800 warm-ups and 12,000 measured calls per round. Plain SSE returned `{ count: 0 }`.
- Bearer verification checked a fixed fixture token. better-mcp and FastMCP used their own hooks. Other entries checked the token before dispatch. Separate probes verified a 401 for both missing and invalid credentials. Progress supplied `_meta.progressToken` and returned a single frame.
- The integer workload validated and echoed an integer. The delay workload added a 5 ms timer with 160 warm-ups and 2,400 timed calls. The large workload used 320 warm-ups and 4,800 timed calls. Both text and structured output carried the same 16 KiB padding. The resulting better-mcp SSE body was about 32.2 KiB.
- Modern requests used `2026-07-28` headers and metadata. tmcp responded with SSE and eight other entries returned JSON. Plain, Bearer and progress preserved the [upstream benchmark's](../scripts/bench-report.ts) timed request and percentile calculations.
- The client consumed the complete response and checked the ID and structured result before recording latency. Independent probes checked discovery, the first and last tools, text, response format and execution counts. Timed calls exclude probes, first calls and warm-ups. The [adapters](../scripts/comparison/adapters.mjs) use shorthand functions for empty better-mcp inputs and register tools per request on the high-level SDK v2 path.

### Plain SSE latency and resource costs

P25–P75 describes the middle half of the five throughput results. Each latency is the median of per-round percentiles. RSS is the median peak server process footprint. CPU combines user and system time per measured call. Small differences alone cannot establish statistical significance.

| Server | P25–P75 calls/s | P50 ms | P95 ms | P99 ms | RSS MiB | CPU µs/call |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| better-mcp | 3,801–5,509 | 2.03 | 7.67 | 13.91 | 123.0 | 170.4 |
| tmcp | 2,890–4,593 | 2.80 | 9.94 | 17.25 | 228.3 | 241.7 |
| Mastra MCP | 2,957–3,162 | 4.30 | 11.96 | 21.55 | 274.7 | 385.9 |
| TanStack AI MCP | 2,011–2,863 | 4.24 | 14.16 | 26.07 | 264.4 | 413.4 |
| Vercel mcp-handler | 2,705–3,056 | 4.69 | 13.48 | 20.38 | 205.0 | 422.1 |
| Hono MCP | 2,383–2,981 | 4.96 | 12.65 | 19.25 | 178.6 | 429.7 |
| Prefect FastMCP TS | 2,205–2,905 | 5.08 | 14.17 | 23.03 | 293.2 | 433.7 |
| Lovable MCP JS | 2,063–2,749 | 5.06 | 15.60 | 26.81 | 250.0 | 485.0 |
| MCP SDK v2 | 2,369–2,518 | 5.57 | 14.92 | 24.20 | 200.0 | 462.5 |
| mcp-use | 2,177–2,479 | 5.46 | 15.94 | 25.41 | 211.3 | 510.8 |
| MCP SDK v1 | 1,905–2,484 | 6.23 | 17.96 | 29.32 | 189.3 | 538.9 |
| FastMCP TS | 1,750–1,849 | 7.53 | 18.72 | 26.30 | 250.3 | 639.8 |

## MCP Drill mixed discovery and calls

We adapted the [mcp-use workload](https://github.com/mcp-use/mcp-use/blob/main/benchmark.md#methodology) using [MCP Drill 284244a](https://github.com/bc-dunia/mcpdrill/tree/284244af63efb109959ccf3cecea0000bad3bfe3) and Node 24.15.0 in Linux ARM64 containers. Each of seven servers ran three rounds per configuration, with a fresh server, controller and worker each time. The mix weighted `tools/list` and `tools/call` 1 to 9.

Both configurations scheduled a 3 s preflight and 5 s at five virtual users. The **ramp** then targeted 50 over 15 s. Actual worker allocations peaked at **41** in all 21 runs. The **hold** shortened the ramp to 12.5 s and allocated **50 for the last 2.5 s** in all 21 runs.

Each rate covers the **whole run**, including discovery and ramp-up. We subtracted failed operations from total operations and divided by the measured duration. Throughput and P95 are medians of three per-run values. Cancellations are three-round totals and account for every failure.

| Server | Ramp (ops/s) | P95 ms | Cancelled | Hold (ops/s) | P95 ms | Cancelled |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| better-mcp | 2,656.5 | 13 | 136 | 2,604.5 | 16 | 280 |
| MCP SDK v2 | 2,010.6 | 17 | 137 | 2,025.0 | 22 | 284 |
| Lovable MCP JS | 1,703.8 | 21 | 136 | 1,711.2 | 24 | 285 |
| TanStack AI MCP | 1,826.2 | 19 | 139 | 1,829.0 | 23 | 284 |
| mcp-use | 1,696.2 | 21 | 137 | 1,703.7 | 24 | 285 |
| tmcp | 2,620.6 | 14 | 140 | 2,612.9 | 17 | 288 |
| Prefect FastMCP TS | 1,808.4 | 20 | 140 | 1,811.2 | 23 | 287 |

- **Ramp** — 985,182 of 986,147 operations succeeded (99.902%). The workload comprised 98,841 discoveries and 887,306 calls (89.98% calls), with 965 cancellations.
- **Hold** — 982,348 of 984,341 operations succeeded (99.798%). The workload comprised 98,691 discoveries and 885,650 calls (89.97% calls), with 1,993 cancellations.

The hold run put better-mcp and tmcp within 0.4% on successful throughput. This short final stage cannot establish sustained capacity at 50 users. Across the hold runs, servers counted 885,642 tool executions while clients recorded 883,874 successful calls. A cancelled request can reach the tool. Check whether a write took effect before retrying it.

## Inspector concurrency steps

The [official Inspector CLI](https://github.com/modelcontextprotocol/inspector/blob/main/clients/cli/README.md) 2.21.0 ran on Node 22.24.0 on a virtual Apple M1 with three cores. One client process called `benchmark_echo` through four successive 30 s stages per server. Each cell shows **successful calls/s and P95 latency in ms** for one stage.

| Server | 10 concurrent | 25 concurrent | 50 concurrent | 100 concurrent |
| --- | ---: | ---: | ---: | ---: |
| better-mcp | 2,266 / 8.27 | 1,965 / 24.45 | 2,267 / 33.96 | 2,343 / 62.31 |
| MCP SDK v2 | 2,057 / 8.95 | 2,142 / 20.24 | 2,106 / 46.23 | 2,456 / 63.56 |
| Lovable MCP JS | 2,198 / 9.41 | 2,627 / 15.94 | 2,550 / 31.36 | 1,368 / 123.81 |
| TanStack AI MCP | 1,668 / 14.01 | 1,975 / 25.20 | 2,050 / 42.27 | 2,079 / 76.03 |
| mcp-use | 1,672 / 13.60 | 2,106 / 21.92 | 1,946 / 41.85 | 2,073 / 73.06 |
| tmcp | 1,496 / 14.01 | 1,886 / 25.45 | 2,350 / 39.43 | 2,259 / 66.81 |
| Prefect FastMCP TS | 1,949 / 10.19 | 1,513 / 32.63 | 2,288 / 37.51 | 2,032 / 79.91 |

All **1,731,285** timed calls succeeded with zero protocol or tool errors. The **1,731,292** server executions include one additional preflight call per server. We counted stderr lines containing `MaxListenersExceededWarning` with warnings enabled. CPU time combines user and system time for the busiest Inspector process.

| Server | Measured calls | Server executions | Warning lines | Client CPU (s) |
| --- | ---: | ---: | ---: | ---: |
| better-mcp | 265,318 | 265,319 | 155,101 | 132.8 |
| MCP SDK v2 | 262,932 | 262,933 | 154,350 | 130.1 |
| Lovable MCP JS | 262,359 | 262,360 | 151,988 | 130.2 |
| TanStack AI MCP | 233,236 | 233,237 | 136,004 | 132.4 |
| mcp-use | 233,998 | 233,999 | 135,439 | 131.7 |
| tmcp | 239,792 | 239,793 | 135,199 | 134.9 |
| Prefect FastMCP TS | 233,650 | 233,651 | 135,107 | 133.1 |

For better-mcp, going from 10 to 100 concurrent requests raised P95 from 8.27 to 62.31 ms while throughput grew only 3.4%. The client logged 1,003,188 warning lines across all seven runs. These timings include client overhead. Repeat with independent load generators before using them to size a server.

## Process startup and first SSE chunk

On the same macOS ARM64 runner, Node 24.15.0 launched a fresh process for each TCP measurement. We rotated server order, discarded ten warm-ups and measured 100 launches per server. Timing starts before spawning and ends at the first successful loopback TCP connection. OS caches can persist. The first MCP call and cloud scheduling are outside this interval.

For the SSE test we adapted [TanStack AI's first-chunk timing](https://github.com/TanStack/ai/blob/main/packages/ai/tests/perf.bench.ts) to a single-frame MCP response over HTTP on Node 22.24.0. One request at a time called a tool with an integer input. We timed the first nonempty read, then consumed and checked the full result. Each round used at least 50 ms of warm-up, a short window of at least 300 ms and at least five calls, then a further 1.25 s.

Cells show **P50 and P95 in ms**. TCP uses all 100 measured launches. SSE uses the median of each percentile over five independent rounds with one or 30 registered tools.

| Server | TCP ready | 1 tool, short | 1 tool, long | 30 tools, short | 30 tools, long |
| --- | ---: | ---: | ---: | ---: | ---: |
| better-mcp | 121.9 / 171.6 | 0.474 / 1.224 | 0.296 / 0.733 | 0.386 / 0.732 | 0.255 / 0.560 |
| MCP SDK v2 | 140.8 / 201.4 | 0.831 / 3.106 | 0.652 / 2.256 | 0.725 / 1.888 | 0.477 / 1.653 |
| Lovable MCP JS | 220.7 / 297.8 | 0.854 / 2.436 | 0.575 / 1.447 | 1.037 / 2.998 | 0.729 / 2.383 |
| TanStack AI MCP | 266.7 / 356.7 | 0.619 / 1.100 | 0.459 / 1.555 | 0.684 / 1.852 | 0.511 / 1.633 |
| mcp-use | 169.6 / 232.5 | 0.705 / 2.577 | 0.496 / 1.343 | 0.925 / 2.640 | 0.610 / 1.778 |
| tmcp | 180.7 / 235.5 | 0.576 / 1.687 | 0.347 / 0.996 | 0.485 / 1.468 | 0.364 / 0.942 |
| Prefect FastMCP TS | 310.3 / 398.5 | 0.763 / 1.996 | 0.554 / 1.978 | 0.715 / 1.683 | 0.552 / 1.269 |

For better-mcp with one tool, first-chunk P50 fell from 0.474 to 0.296 ms in the longer window. Even with the same tool, warm-up and window choice matter. The local echo measures transport and handler latency, without any model generation.

## Controlled comparisons

We repeated the comparison with changes to the order, adapter, SDK layer, tool count and client processes. The controls cover 595 samples and **6,636,000 measured calls with zero errors**.

- On the controls runner, the ten-round plain SSE medians were 4,032 calls/s for better-mcp and 2,888 for MCP SDK v2. In a separate test using the same SDK Node adapter, they were 3,722 and 2,537 calls/s.
- The low-level SDK v2 Server led the progress-token control at 3,431 calls/s, ahead of better-mcp at 2,994. SDK usage matters when selecting a baseline.
- Increasing the catalog from one tool to 100 reduced invocation throughput by 3.0% for better-mcp, 1.6% for tmcp and 32.0% for the high-level SDK v2 path.

### Order sensitivity

Eight implementations ran five rounds, followed by five rounds in the complete reverse order across workloads and entries. The first two columns show each SSE series. The last three use medians over ten rounds, all in successful calls per second. This separate runner has its own measurements.

| Server | Forward | Reverse | SSE, 10 rounds | Bearer | Progress |
| --- | ---: | ---: | ---: | ---: | ---: |
| better-mcp | 3,755 | 4,631 | 4,032 | 3,890 | 2,594 |
| MCP SDK v2 | 2,517 | 3,009 | 2,888 | 2,570 | 2,544 |
| MCP SDK v1 | 2,037 | 2,507 | 2,179 | 2,052 | 2,139 |
| FastMCP TS | 1,599 | 2,051 | 1,861 | 1,688 | 1,705 |
| mcp-use | 2,258 | 2,286 | 2,272 | 2,123 | 2,249 |
| Hono MCP | 2,398 | 2,623 | 2,413 | 2,366 | 2,475 |
| Vercel mcp-handler | 2,482 | 2,399 | 2,474 | 2,554 | 2,611 |
| Mastra MCP | 2,170 | 2,539 | 2,329 | 2,133 | 2,193 |

### Shared Node adapter

`better-mcp + SDK Node`, MCP SDK v2, Lovable, TanStack AI and Lovable's TanStack route all used `@modelcontextprotocol/node@2.1.3`. The default better-mcp and mcp-use entries retain their native adapters for reference. Cells show successful calls per second.

| Server | SSE | Bearer | Progress | Modern |
| --- | ---: | ---: | ---: | ---: |
| better-mcp | 4,521 | 4,571 | 3,227 | 4,089 |
| better-mcp + SDK Node | 3,722 | 4,668 | 3,004 | 4,396 |
| MCP SDK v2 | 2,537 | 2,806 | 2,969 | 3,168 |
| Lovable MCP JS | 2,093 | 2,193 | 2,182 | 2,360 |
| TanStack AI MCP | 2,613 | 2,451 | 2,743 | 2,648 |
| Lovable + TanStack route | 2,241 | 2,287 | 2,131 | 2,184 |
| mcp-use | 2,693 | 2,320 | 2,256 | 2,535 |

### High-level and low-level SDK

The remaining control tables show **successful calls/s and P95 ms** per cell. The low-level path still creates a `Server` per request, with a shared tool map and one asynchronous validation step. Registration, validation and dispatch all differ, so the gap cannot be attributed to a single operation.

| Server | SSE | Progress | Modern |
| --- | ---: | ---: | ---: |
| better-mcp | 4,481 / 7.96 | 2,994 / 11.79 | 4,133 / 8.64 |
| MCP SDK v2 | 3,061 / 11.43 | 2,923 / 12.08 | 2,999 / 11.48 |
| SDK v2 Server | 3,299 / 10.58 | 3,431 / 10.54 | 3,488 / 9.92 |

### One or 100 registered tools

Each round made 320 warm-up and 4,800 measured calls. We checked the entire tool list before timing calls to `read0` in both configurations. This measures how tool count affects invocation. The mixed workload above includes discovery.

| Server | 1 tool | 100 tools | Throughput change |
| --- | ---: | ---: | ---: |
| better-mcp | 4,105 / 9.48 | 3,982 / 9.30 | -3.0% |
| MCP SDK v2 | 2,658 / 12.54 | 1,809 / 18.26 | -32.0% |
| SDK v2 Server | 3,222 / 10.50 | 2,752 / 12.78 | -14.6% |
| Lovable MCP JS | 2,340 / 15.22 | 864 / 37.25 | -63.1% |
| TanStack AI MCP | 2,411 / 14.55 | 1,466 / 25.90 | -39.2% |
| mcp-use | 2,043 / 18.35 | 1,428 / 24.20 | -30.1% |
| tmcp | 3,386 / 11.17 | 3,332 / 10.81 | -1.6% |

### HTTP adapters

The experimental `drain` and `read` variants change response writing and inbound conversion respectively. `web` connects Hono's Node server directly to Fetch. `hono` adds routing. `sdk2-better` places the SDK behind the better-mcp bridge. `node-sdk` uses the official Node adapter. Dashes indicate unmeasured variants.

| Entry | SSE | Progress |
| --- | ---: | ---: |
| `better` | 4,116 / 8.96 | 3,708 / 9.53 |
| `better-drain` | 4,027 / 8.88 | 4,110 / 9.05 |
| `better-read` | 4,090 / 9.03 | 3,423 / 11.07 |
| `better-node-sdk` | 3,717 / 9.10 | 3,624 / 10.31 |
| `better-web` | 3,755 / 9.13 | — |
| `better-hono` | 3,962 / 9.67 | 3,354 / 10.49 |
| `sdk2` | 2,537 / 14.65 | — |
| `sdk2-better` | 2,531 / 15.25 | — |
| `sdk2-web` | 2,761 / 12.65 | — |
| `use` | 2,412 / 15.33 | — |
| `use-node-sdk` | 2,463 / 15.28 | — |

### One or two load generators

Each configuration used 16 outstanding calls and 12,000 measured calls per round. Two servers, two configurations and five rounds gave 240,000 measured calls. Two workers each kept eight requests in flight. The timer ran from the earliest start to the last completion. A second generator can compete for the three virtual cores shared with the server.

| Server | 1 × 16 | 2 × 8 |
| --- | ---: | ---: |
| better-mcp | 4,553 / 7.93 | 4,575 / 8.21 |
| MCP SDK v2 | 3,167 / 11.24 | 2,779 / 13.56 |

## Next performance experiments

The server CPU profiles suggest three follow-up tests. Fetch and Web Streams accounted for 12.1% and 11.2% of non-idle samples on the plain better-mcp path. With progress tokens, garbage collection accounted for 15.0% and SDK code for 13.1%. With large responses, 33.2% of samples fell inside better-mcp. Sampling shares identify places to investigate. They do not predict the speedup from a change.

1. **Progress tokens.** Time [protocol dispatch](../src/json.ts) and [SDK construction](../src/sdk.ts) separately. Measure the cost of per-request registration and test sharing immutable registration data. Keep identity, cancellation and extension state per request. Decide whether to fall back before invoking a tool. Check duplicate execution and error mapping with the [SDK parity tests](../test/sdk-parity.test.ts).
2. **Response writes.** Measure memory and tail latency in the [Node HTTP bridge](../src/node-http.ts) with slow readers. Wait for writable capacity, test disconnects with full buffers, check timeout cleanup and reuse connections after a 413. Run the [lifecycle suite](../test/lifecycle.test.ts) before considering any change to the production write path.
3. **Large results.** [Serialization](../src/result.ts) already reuses one object encoding. Profile the additional text escaping, SSE framing and UTF-8 copies. Preserve both representations, array wrapping and redacted errors. Run [boundary tests](../test/limits.test.ts) for byte limits and `toJSON` calls.

## Reproduction and scope

The [full workloads](https://github.com/cute-baobao/better-mcp/actions/runs/52962973833) used the `@redbao/better-mcp` archive from [v0.1.0](https://github.com/cute-baobao/better-mcp/tree/v0.1.0), SHA-256 `52b4b6e6121783de8b697ebb39a69a0f4d2a383ffef789c374fb372168136699`. See the [version comparison](https://github.com/cute-baobao/better-mcp/actions/runs/52964244075), [per-round dataset](./benchmarks/0.1.0.json) and [locked dependencies and commands](../scripts/comparison/README.md).

A prior Apple M1 Pro pilot measured 10,758 plain SSE calls/s for better-mcp and 6,482 for SDK v2. We excluded the pilot machine, its single Drill round and diagnostic runs from this comparison. Reproduce your network conditions, identity provider, database time and payload distribution before planning capacity.
