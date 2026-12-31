# better-mcp roadmap and release checks

[简体中文](./roadmap.zh-CN.md) · [Guide](./guide.md) · [Publishing](../RELEASING.md) · [CI](../.github/workflows/ci.yml) · [npm workflow](../.github/workflows/publish.yml)

**[0.1.0 is on npm](https://www.npmjs.com/package/@redbao/better-mcp/v/0.1.0).** This roadmap records the work from 0.0.4 through the [0.1.0 release checks](https://github.com/cute-baobao/better-mcp/actions/runs/52971286356). See the [changelog](../CHANGELOG.md), [execution limits and middleware](./guide.md#execution-limits), [benchmarks](./bench.md), [Edge support](./edge.md) and [upgrade guide](./upgrade.md).

Each version must pass the common checks, its own acceptance tests and the regression checks for earlier versions. Mark incomplete checks as **unverified**. Development tags preserve reviewed source commits. Pushing a checkpoint only triggers verification. To publish, preserve that commit's ancestry when merging into `main`, complete the release checks below and have the maintainer [select the tag](../RELEASING.md#development-checkpoints). A checkpoint can exist before the package is available on npm.

## Overview

| Source version | What users get | Evidence required before release |
| --- | --- | --- |
| [0.0.5](#v005) | Prompt resource cleanup on disconnect and consistent behavior across ordinary requests and the SDK | Cancellation and stream cleanup regressions, protocol comparison, performance baseline |
| [0.0.6](#v006) | Limits on slow tools, concurrency and large results | Timeout, overload, cancellation and result boundary tests with actual execution counts |
| [0.0.7](#v007) | Reusable logging, rate limits and audits through middleware | Order, short-circuit, authorization isolation, typing and redaction tests |
| [0.0.8](#v008) | Configuration diagnostics, contract discovery and draft test cases for agents | CLI output samples, exit code matrix, proof of zero tool calls and Test Lab replay |
| [0.0.9](#v009) | MCP over Fetch in additional runtimes | Runtime support matrix, bundle dependency inventory and runtime test logs |
| [0.1.0](#v010) | A documented public API, compatibility scope and upgrade path | Upgrade reports for existing projects, full regression results, bilingual docs and a release rehearsal |

Copy each acceptance table into the corresponding GitHub milestone or release PR. Before merging, complete the record at the end with commit SHAs, test environments and links to results. If an urgent patch is needed, assign an unused version and move the remaining milestones forward.

## Completed versions and measurement baseline

| Source version | Main changes | Behavior to preserve |
| --- | --- | --- |
| [0.0.1](https://github.com/cute-baobao/better-mcp/commit/e95b866) | Type inference, local calls, HTTP, stdio, framework adapters, optional auth, agent skill and MCP Test Lab | Declare tool names once. The default install requires no framework or auth dependencies. Protected tools are HTTP-only. |
| [0.0.2](https://github.com/cute-baobao/better-mcp/commit/c41bf4a) | Tool annotations, optional JSON responses, TypeScript tests and application-level resolution of Test Lab | Preserve explicit `false` annotations. Scopes still govern access. SSE remains the default. |
| [0.0.3](https://github.com/cute-baobao/better-mcp/commit/a3bb391) | Corrected the legacy batch response shape when only one request has a reply | Successful batches always return arrays. Notification-only batches return an empty 202. Empty batches return 400. |
| [0.0.4](https://github.com/cute-baobao/better-mcp/commit/091f0c5) | Reuse compiled tools and parsed request bodies, load the SDK on demand, clean up cancellation listeners, improve serialization and bundle splitting | Apply business transformations once per input. Complex requests still use the SDK. The initial bundle defers the full server SDK. |

### Local reference measurements for 0.0.4

Node.js 22.24.0 on macOS ARM64, ten tools and a small fixed result. Each value is the median of three rounds. The in-process test used legacy SSE and 3,000 sequential calls. HTTP used separate client and server processes with 16 concurrent requests, 160 warm-ups and 2,400 measured calls per round. The client read and checked each complete response.

| Metric | 0.0.1 | 0.0.4 |
| --- | ---: | ---: |
| In-process Fetch throughput | 4,941 calls/s | 18,823 calls/s |
| In-process peak RSS | 201.4 MiB | 88.7 MiB |
| Loopback HTTP throughput | 3,627 calls/s | 7,244 calls/s |
| Loopback HTTP P95 latency | 8.83 ms | 4.08 ms |
| Loopback HTTP server peak RSS | 188 MiB | 114 MiB |

These numbers explain the optimization work. Hardware, SDK versions, authentication and tool costs affect the results. For a release decision, rerun the previous stable version and candidate in the same environment. Avoid using absolute values from this table as thresholds.

<a id="v005"></a>

## 0.0.5 · Request lifecycle and protocol consistency

**Scope** — Address two reproducible boundary cases first, add comparison tests and retain performance reports. Keep the public API unchanged.

| Check | Procedure | Acceptance criteria |
| --- | --- | --- |
| 05-1 Cancellation | Block a tool on a manually controlled promise. Abort after the tool starts, then release it. Cover legacy JSON, SSE and the modern protocol separately. | The tool receives the abort signal. Ordinary JSON stops waiting within the one-second test timeout, preferably returning 499 like the modern path. SSE stops heartbeats and closes. Late results are discarded. Other requests with the same ID remain unaffected. |
| 05-2 Request body | Stream exactly 4 MiB, one byte over, a UTF-8 sequence split across chunks and malformed JSON. Test with a stream that counts cancellations and with real Node HTTP. | Valid boundary requests succeed. Oversized requests return 413 without executing tools. Malformed JSON returns 400. The stream is cancelled or the adapter safely drains it. Clients receive the 413 and subsequent requests succeed. |
| 05-3 Cleanup | Repeat success, validation failure, tool exception, client abort and shutdown 100 times each. Count listeners, active calls and heartbeat timers. | Counts return to baseline once the tools finish. Release blocked tools explicitly to distinguish a caller that stopped waiting from work that actually stopped. |
| 05-4 Protocol comparison | Give the fast path and matching SDK reference the same fixtures for initialization, discovery, calls, notifications, batches, unknown tools, invalid arguments, insufficient permissions and progress metadata. | Compare HTTP status, response type, request ID, result shape, error code and execution count. Document each accepted difference, including the 0.0.3 single-reply batch fix. No unexplained differences remain. |
| 05-5 Performance | Rerun 0.0.4 and the candidate as described below. Archive raw results and summaries. | The controlled run meets the performance budgets. The extended run has no crashes, out-of-memory events or incorrect results. |

Start with [request reading](../src/transport.ts), the [fast path](../src/json.ts), [cancellation management](../src/lifetime.ts) and [protocol tests](../test/json.test.ts). Write a test that reproduces each problem on 0.0.4 before fixing it. Keep the results from before and after the fix.

### Keep performance reports from this version onward

Build each candidate before measuring ordinary SSE, JSON, pre-parsed requests and the modern protocol with the existing in-process benchmarks. Add `call` and `sdk` controls when investigating a difference.

```sh
npm run build
npm run bench:http -- fetch --calls 3000 --tools 10
npm run bench:http -- json --calls 2000 --tools 10 --bytes 16384
npm run bench:http -- parsed --calls 2000 --tools 10 --bytes 16384
npm run bench:http -- modern --calls 2000 --tools 10 --bytes 16384
```

**Common benchmark** — Use `npm run bench`, the separate-process HTTP runner and the reporting job. See the [benchmark guide](./bench.md). Add an authenticated request and an SDK call with progress metadata to the lightweight workload above. Record throughput, P50/P95/P99, peak process RSS, heap after GC, errors, first-call latency and initial SDK load time.

- Alternate baseline and candidate on the same machine for five rounds each. Pin Node, dependencies and inputs. Record medians, both SHAs and the full command.
- For each scenario, the suggested initial budgets allow a throughput drop of up to 10% and increases of up to 15% each for P95 and peak RSS. Repeat a breach once. A second breach blocks the release pending investigation. Use shared CI to track trends and confirm results in a controlled environment.
- Run the server alone in a 128 MiB container for 15 minutes. Use an external client with 16 concurrent lightweight requests. Record the container peak and OOM events. Test the baseline first. If it also fails, document the conditions required for support and review the budget before claiming support at 128 MiB.
- Use the [bundle check](../scripts/check-bundle.ts) to record initial and full gzip sizes. Fail if the full server SDK enters the initial dependency graph. Explain and review any increase of more than 10% in compressed size.

**Release decision** — Pass 05-1 through 05-5, explain every protocol difference and attach before-and-after evidence with a reproducible performance report. Only document a minimum memory configuration after verifying it in the capacity test.

<a id="v006"></a>

## 0.0.6 · Tool execution limits

**Scope** — Add optional tool timeouts, per-process concurrency limits and result size limits. Leave them disabled by default. Document when the timeout starts, how overload is handled, which errors occur and how each transport behaves. Reject excess work immediately to avoid an unbounded queue.

| Check | Procedure | Acceptance criteria |
| --- | --- | --- |
| 06-1 Timeout | Use a controlled clock for success, timeout, explicit cancellation and shutdown. | Each call has one terminal outcome. A timeout signals cancellation once. Errors omit raw application data. All timers are cleared. |
| 06-2 Concurrency | Set a per-tool limit of 3. Block the first three calls, submit another 17 simultaneously, then call a different tool. | Peak active work is 3. All 17 excess calls receive clear overload errors. Other tools remain usable. New calls are accepted immediately after the first three finish. |
| 06-3 Ignored cancellation | Keep the underlying promise pending after a timeout, then submit another request. | The caller receives the timeout promptly. Work still in progress retains its slot until completion and releases it exactly once. |
| 06-4 Results | Test English and Chinese text, arrays and objects one byte below and above the configured limit. Check the size when a summary and structured data coexist. | Measure serialized UTF-8 bytes as documented. Oversized results return a clear error without truncating JSON. Unconfigured tools retain the original response. |
| 06-5 Entry points | Repeat the checks for local calls, stdio, the HTTP fast path and the SDK path. Check denials separately on protected tools. | Limits have consistent semantics. Failed authorization never admits work. Document that quotas apply to one process and do not span instances. |

**Release decision** — Pass all 05 regressions and checks 06-1 through 06-5. Include peak concurrency, recovery after timeout and a comparison with an existing application that has no limits configured.

<a id="v007"></a>

## 0.0.7 · Composable middleware

**Scope** — Support global and per-tool middleware, typed context extensions, early returns and cleanup on exceptions. Provide logging, rate limiting, auditing and tracing examples. Keep third-party monitoring optional.

| Check | Procedure | Acceptance criteria |
| --- | --- | --- |
| 07-1 Order | Record entry and exit events for global and tool middleware. Simulate exceptions, cancellation and repeated `next()` calls. | Normal order is global entry → tool entry → execution → tool exit → global exit. Cleanup still runs on exceptions. Repeating `next()` never duplicates writes. |
| 07-2 Authorization | Discover and directly call a write tool as anonymous, read-only and write-enabled users. Have middleware try to override the verified identity. | Anonymous calls receive 401 and read-only calls receive 403. Both produce zero writes. Authorized calls execute once. Ordinary middleware cannot override authorization decisions. |
| 07-3 Isolation | Send 50 concurrent calls each for two identities with distinct request IDs. Search logs, errors and snapshots for synthetic secrets. | No identity or request ID crosses requests. No synthetic secrets appear. Protected definitions still reject local and stdio calls. |
| 07-4 Types and dependencies | Add positive and negative TypeScript fixtures. Install the core package and optional plugins separately. Run an existing project. | Injected fields are inferred. Access to absent fields fails compilation. The core install adds no vendor logging or monitoring SDKs. Applications without middleware keep their existing behavior. |

**Release decision** — Pass authorization and type checks. Attach a redacted trace and a runnable example. Verify middleware short circuits, timeouts and concurrency slot release together in one test.

<a id="v008"></a>

## 0.0.8 · Diagnostics and contracts for agents

**Scope** — Add the CLI commands below. Keep `inspect`, `snapshot`, `diff`, `call` and `cases`. See the [API contract](./api-0.1.json) for the command inventory. The repository benchmark scripts remain independent.

| Check and command | Procedure | Acceptance criteria |
| --- | --- | --- |
| 08-1 `doctor` | Prepare a healthy project, one missing Test Lab, one with an invalid entry path and one with advisory annotation warnings. | Each diagnostic has a stable code, location, severity and suggested fix. Blocking errors are distinct from warnings. Missing dependencies are identified. |
| 08-2 `validate` | Check valid definitions, invalid tool names, invalid schemas and a restricted tool missing auth. | Valid projects pass. Errors identify the affected tool. Document whether importing the entry executes its top-level code. |
| 08-3 `explain` and `export` | With the same identity, compare one tool description, the full inventory and `inspect` output. Export twice. | Names, annotations, input shapes and visibility match. Fixed inputs produce stable output without hidden tools or credentials. |
| 08-4 `generate cases` | Generate drafts for valid input, missing arguments, incorrect types and unknown tools. Review before replaying in an isolated example. | Generation executes zero tools and preserves existing files. Values requiring manual input are marked. MCP Test Lab can run reviewed examples. |
| 08-5 Agent integration | Start a blank project from the npm archive. Follow the skill through initialization, diagnostics, generation, replay, a contract change and `diff`. | Each command emits one parseable JSON document on stdout. Logs go to stderr. Exit 0 indicates success, 1 a failed check or changed contract and 2 an input or environment error. |

**Release decision** — Keep success and failure samples for every command. Pass all previous CLI cases. Generation, diagnostics, explanations and exports never invoke business tools on their own. Only import trusted entries and document top-level side effects. Update the project skill, scaffolded `AGENTS.md` and both language guides.

<a id="v009"></a>

## 0.0.9 · Cross-runtime Fetch entry

**Scope** — Separate the HTTP core from Node-specific dependencies. Verify the local Cloudflare Workers runtime, workerd, first. Evaluate Bun, Deno and Vercel Edge separately and document support levels. Keep the main Node entry. The Edge entry makes no commitment to `listen`, stdio or the CLI.

| Check | Procedure | Acceptance criteria |
| --- | --- | --- |
| 09-1 Dependencies | Import only the proposed Edge entry in an isolated consumer. Inspect every static and reachable dynamic dependency. Retest with Node compatibility disabled. | Paths claiming native support contain no Node-specific modules or implicit polyfills. Document configuration and limitations wherever compatibility flags are required. |
| 09-2 Protocol | Run the installed package in workerd. Use an independent client for initialization, discovery, calls, batches, errors, JSON, SSE and cancellation. | All advertised protocol and transport cases pass. Record runtime version, compatibility date, configuration, package size and logs. |
| 09-3 Authentication | Test anonymous, read-only and write-enabled requests with synthetic identities. Check isolation between requests. | Verify 401, 403 and successful responses. Denied requests perform zero writes. List supported auth plugins individually. |
| 09-4 Compatibility matrix | Repeat the contract suite in Bun, Deno and the available test runtime for each target platform. Rerun the full Node matrix. | Mark each platform verified, experimental or unverified. Builds alone cannot establish runtime behavior. Local simulations cannot establish hosted support. |

**Release decision** — Require the full Node matrix and all mandatory workerd checks before listing the Edge entry as supported. Keep other platforms experimental or unverified until runtime evidence exists. If the primary target fails, defer Edge support and revise the roadmap.

<a id="v010"></a>

## 0.1.0 · Public API and upgrade commitments

**Scope** — Freeze this cycle's public API and distinguish stable features from experiments. Provide a downloadable bilingual documentation site in CI, an upgrade guide, plugin development notes and a compatibility matrix. Publish the compatibility and deprecation policy for 0.1.x.

| Check | Procedure | Acceptance criteria |
| --- | --- | --- |
| 10-1 API inventory | Compare package exports, declarations, CLI JSON, error codes and tool contracts with 0.0.4 and the preceding version. | Classify each change. Explain every breaking change. Provide alternatives and runnable examples for required migrations. |
| 10-2 Upgrade rehearsal | Replace 0.0.4 with the candidate archive in a basic project, a Hono + Better Auth project and a stdio project. Follow the migration guide. | All three projects compile and run. Compare snapshots under the same identity and document all expected differences. Unauthorized writes remain at zero. |
| 10-3 Docs and examples | Follow each language's quick start in a fresh directory. Run the plugin, auth and Test Lab examples. Build the documentation site and check internal links. | Examples in both languages pass. The site builds with zero broken internal links. Examples contain no real credentials. Experimental features are clearly marked. |
| 10-4 Release rehearsal | Run all common checks and applicable scenarios from 05 through 09 on the candidate commit. Install the same archive in isolation and run an npm dry run. | Attach the compatibility matrix, performance report, upgrade record, changelog and known limitations. Every supported combination has test evidence. |

**Release decision** — Resolve all authorization bypasses, cross-request data leaks, duplicate writes, protocol incompatibilities, crashes and installation failures. Document known experimental limitations and ensure they leave the default entry unaffected. The release owner must review the record before creating a stable tag.

## Release criteria for every version

### 1. Verify a clean checkout locally

The following commands were available in 0.0.4. Check that the root versions in `package.json` and `package-lock.json` agree. Use Node.js 22.18 or later. Run in a temporary checkout so `npm ci` leaves the dependencies in your everyday workspace intact.

```sh
set -eu
npm ci
npm test
npm run --silent test:lab
npm run test:package -- --out-dir artifacts/release
version=$(node -p 'require("./package.json").version')
file="./artifacts/release/redbao-better-mcp-$version.tgz"
tar -tzf "$file"
npm publish "$file" --dry-run --access public --ignore-scripts
```

| Check | Passing criteria |
| --- | --- |
| Build and tests | Strict types, editor inference, protocol, adapters, CLI and authentication tests have zero failures. Never skip or remove critical cases to pass a check. |
| MCP Test Lab | All tabletop examples in the repository pass. For auth changes, also run `npm run test:auth` with isolated Better Auth sessions and OAuth clients to verify permissions. |
| Package | Verify isolated installation, declarations, optional dependencies, ESM, bundle splitting and the CLI. Inspect the archive for credentials, logs and temporary files. |
| Publishing rehearsal | The dry run shows `@redbao/better-mcp`, the candidate version and public access. It performs no upload and cannot verify publishing permission. |
| Documentation | Update release notes, migration steps and known limitations. Back each public contract change with tests and examples. |

One local 0.0.4 baseline included 98 automated tests, 5 repository Test Lab cases and 4 scaffold cases from the package. Count them separately. Evaluate subsequent versions by scenario coverage and observed results. These historical counts are reference values.

### 2. Decide whether to publish

- [ ] The candidate commit is on `main`. The working tree is clean. The package and lockfile versions match. The target version is still unpublished on npm.
- [ ] Node 22.18.0, 24.x and 26.x tests and the independent packaging job passed for the corresponding commit.
- [ ] All required checks for this and previous versions have passing records. Attach manual evidence for checks outside CI.
- [ ] All public API differences have been reviewed. All blockers are resolved. Any performance breach was retested and resolved. The release owner has signed off.
- [ ] The release owner has checked npm Trusted Publishing, the repository, `publish.yml` and the `npm` environment against [RELEASING.md](../RELEASING.md).

**Pause publication if any required item fails or remains unverified.** Preserve an existing development tag and have the maintainer select it manually for publication. If no matching tag exists, the maintainer pushes a stable tag matching the package version exactly. The workflow reruns CI, verifies that the tagged commit belongs to `main`, checks the archive's identity and SHA-512, then uploads the same CI artifact that passed verification. Branch pushes alone never publish to npm.

### 3. Confirm publication

1. Check the publish job logs, target version and `dist.integrity` returned by npm. The integrity value must match the archive from that tag's CI run exactly.
2. Install the exact version in a blank project independent of this repository. Verify the CLI version, call `add` over stdio and run the scaffold cases. Start the following example at the repository root on the just-published commit.

```sh
set -eu
version=$(node -p 'require("./package.json").version')
work=$(mktemp -d)
cd "$work"
npm init -y
npm pkg set type=module
npm install --ignore-scripts "@redbao/better-mcp@$version" zod@4
npm install --ignore-scripts -D mcp-test-lab@^2.1.2
npx --no-install @redbao/better-mcp --version
npx --no-install @redbao/better-mcp init
npx --no-install @redbao/better-mcp call add --args '{"a":24,"b":18}'
npx --no-install @redbao/better-mcp cases
```

3. Confirm the installed version using `result.version` from `--version`. The example server defines `serverInfo.version` in the call result. Check that `add` returns the text `"42"` and all scaffold cases pass. Archive the workflow link, installation log and redacted results. Mark the release **published and verified**.
4. If npm accepts the upload before the version becomes visible, the workflow retries only the lookup for about five minutes. On timeout, mark it **uploaded, verification pending**. Stop immediately and investigate any digest mismatch. Retry publication only after confirming that the version is absent and the cause has been fixed. For a faulty version already on npm, document the impact, advise users to pin the previous working version temporarily and release a new patch.

## Release record template

Copy this into the release PR. For each check, record its ID, expected result, actual result and log link. Identify synthetic test roles only. Keep tokens, cookies and personal information out of the record.

```md
### @redbao/better-mcp <version> acceptance record

- Candidate SHA / previous stable SHA / owner / date
- Scope and deferred items
- Node and runtime matrix, CI links
- Results by check ID and regression evidence for prior versions
- MCP Test Lab, auth denials and evidence of zero writes
- Baseline and candidate medians, percentage changes and retest results
- Archive filename, SHA-512, isolated install and dry-run results
- Compatibility changes, upgrade notes and known limitations
- Pre-release decision [ ] Ready to tag  [ ] Paused, blockers and owners
- Post-release record (tag, publish job, npm integrity, blank project verification)
- Final status [ ] Verification pending  [ ] Published and verified  [ ] Patch required
```
