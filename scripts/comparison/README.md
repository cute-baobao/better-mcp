# Reproduce the 0.1.0 comparison

Use **Actions → Compare MCP servers → Run workflow** for the full study. The
[workflow](../../.github/workflows/compare.yml) runs independently of publishing.
The workflow checks the tag against commit `b0a3eaefef1db7edcf422accb4ff902d7675dd43`,
rebuilds `@redbao/better-mcp@0.1.0` and verifies the archive's SHA-256 before the smoke test.
The benchmarks use synthetic data and loopback HTTP. Their private dependency sets
have separate lockfiles and stay outside the published package. The final job attaches
`benchmark-report-0.1.0` with a verified JSON dataset.

## Verify a complete run

From the repository root, use Node 22.24.0 and the GitHub CLI. Set `RUN_ID` to the
numeric ID of a successful comparison run. Raw artifacts expire after 14 days. The combined report is kept for 30 days.
Reusing them avoids installing the frameworks, Go modules and container images locally.

```sh
set -eu
raw="artifacts/validation/comparison-${RUN_ID:?Set RUN_ID}"
mkdir -p artifacts/validation
mkdir "$raw"
gh run download "$RUN_ID" --pattern 'comparison-*' --dir "$raw"
node --test scripts/comparison/*.test.mjs
node scripts/comparison/collect.mjs "$raw" "$raw/report.json"
```

The tests and collector need only Node. For an offline replay, supply six directories under
`$raw` named `comparison-field`, `comparison-controls`, `comparison-clients`,
`comparison-drill`, `comparison-versions` and `comparison-capacity`. Keep the extracted
directory structure. The first four each need exactly one `fixture.json` alongside their
data. The separate `comparison-fixture` archive is useful for local runs.

The collector checks fixture identity, host and workload settings, round coverage,
execution counts, error accounting, paired budgets and container limits before writing
the report. It expects macOS ARM64 for field, controls and clients, and Linux ARM64 for
Drill. On failure, inspect the named job and raw files. Keep failed attempts separate
and rerun the affected study in full. To rebuild the documentation snapshot from
verified inputs, use `docs/benchmarks/0.1.0.json` as the output path.

## Run individual workloads locally

Use the workflow's verified tarball as `BENCH_TGZ` or build it from the trusted tag.
Keep this checkout on a revision containing the comparison scripts. Use Bash, Git,
`tar`, `shasum`, npm and exactly Node 22.24.0. Dependency installation can use the network.

```sh
set -eu
test "$(git rev-parse 'v0.1.0^{commit}')" = b0a3eaefef1db7edcf422accb4ff902d7675dd43
work=$(mktemp -d)
git archive v0.1.0 | tar -x -C "$work"
(cd "$work" && npm ci --no-audit --no-fund && npm pack --ignore-scripts)
export BENCH_TGZ="$work/redbao-better-mcp-0.1.0.tgz"
bash scripts/comparison/run.sh quick
bash scripts/comparison/run.sh field
```

Each invocation prints its own `arena/data` directory under `BENCH_OUT` (an existing
directory) or the system temporary directory. Keep the fixture metadata, raw JSONL,
configuration, profiles and summaries. Run one workload at a time on an idle machine.

| Mode | Workload |
| --- | --- |
| `quick` | Seven probes and one short SSE round, excluded from results |
| `field` | Five rounds of six SSE workloads across twelve implementations, plus modern MCP on nine |
| `controls` | Reverse order, shared adapters, low-level SDK, one vs. two load generators, bridges, tool counts and CPU profiles |
| `first` | SSE first chunk, one and thirty tools |
| `cold` | Process launch to TCP connect, ten warm-ups and one hundred measurements per target |
| `steps` | Inspector CLI 2.21.0 at 10, 25, 50 and 100 concurrent requests, thirty seconds each |
| `clients` | First chunk, cold starts and Inspector in sequence |
| `drill` | Two three-round mixed discovery and invocation workloads on Linux ARM64 |
| `all` | Field, controls, clients and Drill in sequence on a compatible Mac with Docker |

Cold measurements use Node 24.15.0 on macOS ARM64. Set `NODE24` to its absolute path
to skip the download. Drill requires Go 1.24+, `curl` and Docker on a local Unix socket
with native Linux ARM64 containers. The helper verifies the
[MCP Drill source](https://github.com/bc-dunia/mcpdrill/tree/284244af63efb109959ccf3cecea0000bad3bfe3)
and module locks before building. The controller, worker and server share an isolated
loopback namespace. The workflow runs the [version and capacity checks](../../docs/bench.md)
as separate jobs. A local `all` run produces one data directory and cannot replace the six
workflow artifacts.

## Interpret the measurements

- The driver checks the source hash and preserves the timed SSE path in
  [bench-report.ts](../bench-report.ts). To check a single series, pass the file stem
  without `.config.json` or `.jsonl`, e.g. `node scripts/comparison/gate.mjs /path/to/arena/data/field`.
  A second stem supplies a matching baseline. A single series returns `uncompared`.
- `field.groups` and `controls` report medians of individual round metrics. Read each
  target's `rounds` arrays in the order of the top-level `metrics` list. Throughput uses
  calls/s, latency ms, memory bytes, and CPU µs/call. `iqr` gives throughput P25 and P75.
  Compare targets within one workload on one host. Keep partial runs and different
  machines separate. Modern MCP uses JSON except for `tmcp`, which returns SSE.
- `clients` distinguishes TCP readiness, first response chunk and Inspector end-to-end
  latency. Inspector counts exclude one preflight call. Check client CPU and warnings
  before interpreting throughput. Each entry in `firstSamples.windows` gives count,
  duration (ms), first-chunk P50/P95/P99 and full-body P50/P95/P99 (ms) in that
  order for the warm-up, short and extended windows. The `cold` table is target,
  TCP P50/P25/P75/P95/P99 (ms) and count. The `mixed` tables give target, successful
  operations/s, P95 and P99 (ms), total operations/s, call share (%), total
  cancellations and stability score.
- `mixed` records actual worker allocations. Both ramps target 50 users. Only the second
  reserves a final 2.5 seconds for 50. Successful operations/s exclude cancellations
  and use the entire measured duration, including discovery and ramp-up.
- `versions` compares paired better-mcp revisions on the same host and records starter
  bundle sizes. A throughput drop over 10% or a P95 or peak RSS increase over 15%
  triggers review. Keep both attempts when repeating a flagged pair. Peer rankings
  have no release threshold. `capacity` measures a 15-minute Linux cgroup run per
  revision under 128 MiB. Its peak covers the cgroup and differs from process RSS.
