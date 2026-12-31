# Performance benchmarks

[简体中文](./bench.zh-CN.md) · [Benchmark runner](../scripts/bench.ts) · [Release checks](../RELEASING.md)

`npm run bench` builds the current checkout, measures six in-process paths and opens a real loopback socket for three HTTP scenarios. Compare a clean candidate to a trusted local ancestor tag. The runner checks out that tag in a temporary directory and runs its install scripts.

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

Run `npm run bench -- --baseline v0.0.4 --calls 12000 --capacity` to include a 15-minute candidate check, or `npm run bench:container -- . 900` after a build. Use local Docker with cgroup v2 and a local Unix socket. The default image is `node:22-bookworm-slim`. Pin `BENCH_IMAGE` for reproducible runs.

A host client makes 16 concurrent lightweight requests against one Linux server with memory and swap together limited to 128 MiB. Check completed calls, cgroup peak, zero errors, zero OOM and `killed: "false"`. This excludes application data, databases and real authentication. The container peak and macOS worker RSS are different metrics. No production memory minimum is implied.
