# Performance benchmarks

[简体中文](./bench.zh-CN.md) · [Benchmark runner](../scripts/bench.ts) · [Release checks](../RELEASING.md)

`npm run bench` builds the current checkout, runs three HTTP scenarios over loopback and then measures six in-process paths. Compare a clean candidate to a trusted local ancestor tag. The runner checks out that tag in a temporary directory and runs its install scripts.

```sh
npm ci
npm run bench
npm run --silent bench -- --baseline v0.0.4 --calls 12000 --json > benchmark.json
```

Without a baseline the report says `uncompared`. The paired run includes both commit SHAs. Use `--calls` with a positive multiple of 16. Run without other builds on the same machine. Preserve the JSON and exit status.

## How to read the results

- `internal` covers direct call, SDK control, SSE Fetch, JSON, pre-parsed JSON and modern MCP. The last three use 16 KiB padding. For one path use `npm run bench:http -- json --calls 2000 --tools 10 --bytes 16384`.
- `http.reports` uses separate Node client and server processes, 10 tools and 16 concurrent requests. The three scenarios are SSE, a synthetic Bearer verifier and a progress token that activates the SDK. Each response is fully read and checked. Authentication excludes an external database or identity service.
- Five rounds alternate baseline and candidate. Each defaults to 160 warm-up and 2,400 measured calls. With `--calls 12000` these become 800 and 12,000. Compare medians within each scenario. Throughput is requests per second. Latency and startup use milliseconds. Memory uses bytes. `firstSdkMs` is populated only on the SDK path.
- With a baseline, a drop in throughput over 10% or an increase in P95 or peak RSS over 15% sets `budget: review` and exits 1. Repeat a breach under controlled conditions. If it persists, investigate before releasing. Errors or incorrect replies fail the run. Tag pushes and manual CI runs upload an unpaired `http-benchmark` trend artifact.

## 0.1.0 against two baselines

[Paired run](https://github.com/cute-baobao/better-mcp/actions/runs/52964244075) · [Individual rounds](./benchmarks/0.1.0.json) · [Compare 12 server implementations](./comparison.md)

The same Apple M1 virtual machine ran 0.1.0 against 0.0.9, then against 0.0.4 on macOS ARM64 with 3 cores, 7 GiB and Node 22.24.0. Values are medians of five alternating rounds, each with 800 warm-ups and 12,000 timed calls. Each arrow starts at the baseline and ends at its paired 0.1.0 run.

| Baseline | Scenario | Calls/s | Change | P95 ms | Peak RSS MiB |
| --- | --- | ---: | ---: | ---: | ---: |
| 0.0.4 | SSE | 6,015 → 6,651 | +10.6% | 7.11 → 6.07 | 146.5 → 139.9 |
| 0.0.4 | Bearer | 5,797 → 6,001 | +3.5% | 6.52 → 6.07 | 143.8 → 147.0 |
| 0.0.4 | Progress | 3,794 → 3,782 | −0.3% | 9.65 → 9.19 | 232.1 → 227.2 |
| 0.0.9 | SSE | 6,006 → 5,889 | −2.0% | 6.60 → 6.43 | 143.9 → 146.6 |
| 0.0.9 | Bearer | 5,712 → 5,728 | +0.3% | 6.99 → 6.53 | 141.6 → 142.3 |
| 0.0.9 | Progress | 4,486 → 4,987 | +11.2% | 8.06 → 7.62 | 235.4 → 226.3 |

Both comparisons passed on the first attempt with zero errors. All 64 runtime and declaration files match byte for byte between 0.0.9 and 0.1.0. The 11.2% variation on the progress path illustrates how much conditions can affect these samples. Read across a single row.

The starter grew from 39,368 to 41,067 bytes gzip on initial load since 0.0.4, and from 142,431 to 144,295 bytes with every transport. Both sizes match 0.0.9. These are bundled application sizes. The npm archive is measured separately.

### Independent repeat on Apple M5

[All three local attempts](./benchmarks/0.1.0-local.json) used Node 22.24.0 and the same five-round script. Against 0.0.9 the throughput changes ranged from −1.9% to +0.9%. The first 0.0.4 comparison flagged SSE (−14.6% throughput, +20.6% P95) and progress (−12.7% throughput, +25.5% P95). SSE throughput for the candidate alone ranged from 10,575 to 18,595 calls/s in that run.

The full repeat passed. Throughput changed by +7.3% for SSE, +12.3% for Bearer and −8.4% for progress. Progress P95 rose 13.9%, close to the 15% review threshold. Keep testing this path. The macOS desktop and the virtual machine have separate reports.

## Local paired samples

Node 22.24.0 on macOS ARM64, 12,000 calls per round. Read across one row. CPU load varied across runs. Comparing different rows cannot establish a release-to-release trend or a production SLA.

| Baseline → candidate | SSE req/s | SSE P95 ms | SSE peak RSS MiB | Bearer req/s | SDK req/s |
| --- | ---: | ---: | ---: | ---: | ---: |
| 0.0.4 → 0.0.5 | 10,814 → 10,765 | 3.07 → 3.16 | 154.8 → 161.9 | 10,708 → 11,400 | 6,737 → 6,805 |
| 0.0.5 → 0.0.6 | 9,557 → 10,296 | 3.42 → 3.29 | 159.3 → 158.6 | 9,223 → 9,832 | 5,743 → 5,828 |
| 0.0.6 → 0.0.7 | 8,713 → 8,723 | 3.97 → 3.92 | 154.3 → 160.5 | 8,311 → 8,652 | 5,017 → 4,593 |
| 0.0.7 → 0.0.8 | 7,363 → 6,731 | 4.69 → 5.35 | 157.0 → 157.8 | 7,494 → 7,146 | 4,407 → 4,476 |
| 0.0.8 → 0.0.9 | 7,636 → 8,727 | 4.89 → 3.97 | 157.7 → 155.0 | 8,026 → 8,403 | 4,553 → 5,030 |

The 0.0.8 SSE P95 increase was 14.0%, close to the 15% limit. The original 0.0.5 short samples were noisy under parallel builds. The table uses the longer run for every candidate. Test your own tool cost, identity provider and payload distribution.

## Capacity is a separate test

Both versions ran sequentially on the same Linux ARM64 host for 15 minutes each, with Node 22.24.0 and a [pinned image](./benchmarks/0.1.0.json). The driver used 16 concurrent callers and ten lightweight tools under a combined 128 MiB cgroup v2 memory and swap limit. Each version has 15 minute readings. The final count includes requests that finished draining after the time limit.

| Version | Successful calls | Cgroup peak | Errors | OOM / killed |
| --- | ---: | ---: | ---: | --- |
| 0.0.4 | 2,849,143 | 50.63 MiB | 0 | 0 / no |
| 0.1.0 | 2,904,082 | 49.48 MiB | 0 | 0 / no |

Run `npm run bench -- --baseline v0.0.4 --calls 12000 --capacity` to include a 15-minute candidate check, or `npm run bench:container -- . 900` after a build. Use local Docker with cgroup v2 and a local Unix socket. The default image is `node:22-bookworm-slim`. Pin `BENCH_IMAGE` for reproducible runs.

A host client makes 16 concurrent lightweight requests against one Linux server with memory and swap together limited to 128 MiB. Check completed calls, cgroup peak, zero errors, zero OOM and `killed: "false"`. This excludes application data, databases and real authentication. The container peak and macOS worker RSS are different metrics. No production memory minimum is implied.
