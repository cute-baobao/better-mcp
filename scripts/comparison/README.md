# Reproduce the 0.1.0 comparison

The [comparison workflow](../../.github/workflows/compare.yml) is independent of publishing.
Use **Run workflow** for the full study. It rebuilds the package from the immutable v0.1.0
commit, verifies its SHA-256, runs a short smoke test, then runs each study on a separate host.
Only loopback fixtures and synthetic data are used. Benchmark dependencies are private, pinned
by their own lockfiles and installed outside the application. They are excluded from npm.

For a local run, start at the repository root with Node 22.24.0. Use the tested archive from
the workflow or build it from the trusted v0.1.0 tag in a temporary directory.

```sh
set -eu
work=$(mktemp -d)
git archive v0.1.0 | tar -x -C "$work"
(cd "$work" && npm ci && npm pack --ignore-scripts)
export BENCH_TGZ="$work/redbao-better-mcp-0.1.0.tgz"
bash scripts/comparison/run.sh quick
bash scripts/comparison/run.sh field
```

Each invocation creates a clean directory and prints its location. Keep the JSONL samples,
configuration and fixture hash. Use the same host within a comparison. Never combine timing
samples from different machines or from partial runs.

| Mode | Workload |
| --- | --- |
| `quick` | Seven smoke checks and one short SSE round, excluded from results |
| `field` | Five rounds of six workloads across twelve implementations, plus modern MCP on nine |
| `controls` | Reverse order, shared adapters, low-level SDK, two load generators, tool counts and CPU profiles |
| `first` | SSE first chunk, one and thirty tools |
| `cold` | Process launch to TCP connect, ten warm-ups and one hundred measurements |
| `steps` | Inspector CLI 2.21.0 at 10, 25, 50 and 100 concurrent requests, thirty seconds each |
| `clients` | First chunk, cold starts and Inspector in sequence |
| `drill` | Two three-round mixed discovery and invocation workloads on Linux ARM64 |
| `all` | All long tests in sequence on a compatible Mac with Docker |

Cold measurements use Node 24.15.0 on macOS ARM64. Set `NODE24` to that binary to reuse it.
Drill requires Go 1.24+ and Docker on a local Unix socket with native Linux ARM64 containers.
The helper verifies the [MCP Drill source](https://github.com/bc-dunia/mcpdrill/tree/284244af63efb109959ccf3cecea0000bad3bfe3)
and dependency locks before building. Its controller, worker and server share an isolated
loopback namespace. The regular ramp targets 50 users. The second configuration reserves
2.5 seconds for an explicit allocation of 50. Report actual allocations, cancellations and
successful operations divided by measured duration for each configuration.

Run `node --test scripts/comparison/gate.test.mjs` without installing the benchmark dependencies.
The driver preserves the timed SSE path in [bench-report.ts](../bench-report.ts).
For example, `node scripts/comparison/gate.mjs /path/to/arena/data/field` validates all samples.
Use a second stem only for a compatible paired baseline. Release budgets compare versions of
better-mcp on a fixed machine. Peer rankings, client-limited loads and shared runners do not
decide release eligibility.
