# Fetch on edge runtimes

[Guide](./guide.md) · [简体中文](./edge.zh-CN.md) · [Worker example](../examples/worker.ts)

Use the ESM entry `@redbao/better-mcp/edge` for a dedicated MCP route. Keep the server in module scope. Route other traffic in the host application.

```ts
import { defineMcp } from '@redbao/better-mcp/edge'
import { z } from 'zod'

const mcp = defineMcp({
  name: 'edge-calculator',
  tools: {
    add: {
      input: { a: z.number(), b: z.number() },
      timeout: 2000,
      execute: ({ a, b }) => a + b,
    },
  },
})

export default { fetch: mcp.fetch }
```

The handler accepts POST and supports `fetch`, `fetchParsed` and `close`. The latter cancels every active call on that instance. Use it at shutdown only. For local calls, listening, stdio and the CLI keep the main Node entry. An existing Node app requires no changes.

## Tested environments

| Target | Level | Scope |
| --- | --- | --- |
| Node 22.18+, 24, 26 | Supported | Node test matrix, CLI and installed package. Fetch contract runs on Node too. |
| workerd 2026-12-29 | Supported locally | Compatibility date `2026-12-01`, zero compatibility flags. Real loopback HTTP. |
| Bun 1.5.0 and Deno 2.9.10 | Experimental | Local HTTP tests of the same browser bundle. |
| Vercel Edge VM 5.0.0 | Experimental | In-process `@edge-runtime/vm` tests. |
| Hosted deployments | Unverified | Platform proxies, bindings and production credentials were not exercised. |

The test bundles all reachable modules, including lazy SDK code, with esbuild browser resolution and `workerd` and `worker` conditions. No Node imports, shims or unresolved modules are permitted. The [fixture](../scripts/edge-worker.mjs) includes several servers, Zod, tracing and authentication. The report measures this entire application and lists its imports. A smaller app can differ.

The [contract](../scripts/edge-contract.ts) checks initialization, notification, discovery, pre-parsed requests, JSON, SSE, batches, SDK progress, modern headers, errors and cancellation. Synthetic identities exercise `bearer`, `apiKey`, `defineAuth` and the `betterAuth` adapter with a local session API fixture. Rejected writes are counted. Better Auth itself, OAuth, JWT and vendor SDKs need separate runtime verification. The Node suite covers real isolated Better Auth sessions and OAuth clients.

## Cancellation

All tested runtimes honored an explicit Request signal. A TCP reset reached the pending tool on workerd, Bun and Deno. Aborting a Node Fetch client did not reliably trigger the incoming signal on local workerd. Bun and Deno propagated it in the same test. Use a finite tool timeout and forward the tool signal to downstream work. Check the [Cloudflare Request signal setting](https://developers.cloudflare.com/workers/configuration/compatibility-flags/#enable-requestsignal-for-incoming-requests) for older compatibility dates.

## Reproduce

Install workerd on PATH or point `WORKERD_BIN` at its executable. From the repository run the following commands. CI verifies a pinned workerd binary and tests the same archive it packages.

```sh
npm ci
npm run test:package -- --out-dir artifacts/release
version=$(node -p 'require("./package.json").version')
npm run test:edge -- --archive "artifacts/release/redbao-better-mcp-$version.tgz" --report edge-report.json
```

For the optional targets provide `BUN_BIN`, `DENO_BIN` and `EDGE_VM_MODULE` (absolute path to the installed `@edge-runtime/vm` package) or make them resolvable locally. Each requested runtime must be available.

```sh
npm run test:edge -- --archive "artifacts/release/redbao-better-mcp-$version.tgz" --runtimes node,workerd,bun,deno,vm --report edge-all.json
```
