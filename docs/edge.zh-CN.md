# Edge 运行时的 Fetch 接入

[使用指南](./guide.zh-CN.md) · [English](./edge.md) · [Worker 示例](../examples/worker.ts)

在专用的 MCP 路由中使用 ESM 入口 `@redbao/better-mcp/edge`。把服务实例放在模块作用域中复用，其他路径由应用处理。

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

该入口接收 POST，只提供 `fetch`、`fetchParsed` 和 `close`。关闭实例会中止它正在处理的所有请求，请只在停用时调用。需要本地调用、端口监听、stdio 或 CLI 时继续使用 Node 主入口，原有 Node 项目无需迁移。

## 运行时支持矩阵

| 目标 | 级别 | 验收范围 |
| --- | --- | --- |
| Node 22.18+、24、26 | 支持 | Node 测试矩阵、CLI 和独立安装包。另在 Node 验证 Fetch 契约。 |
| workerd 2026-12-29 | 支持本地运行时 | 兼容日期 `2026-12-01`，无兼容开关，真实本机 HTTP。 |
| Bun 1.5.0 和 Deno 2.9.10 | 实验性 | 同一浏览器构建产物的本机 HTTP 测试。 |
| Vercel Edge VM 5.0.0 | 实验性 | 通过 `@edge-runtime/vm` 进行进程内测试。 |
| 托管平台 | 未验证 | 尚未验证平台代理、绑定或生产凭据。 |

用 esbuild 的浏览器模式及 `workerd`、`worker` 条件打包所有可达依赖，包括动态加载的 SDK。验收拒绝 Node 专属导入、垫片或未打包的依赖。[测试应用](../scripts/edge-worker.mjs)包含多个服务、Zod、追踪和鉴权。报告记录整个测试应用的体积和模块清单，具体项目的体积会有所不同。

[契约测试](../scripts/edge-contract.ts)覆盖初始化、通知、发现、预解析请求、JSON、SSE、批次、SDK 进度、现代协议头、异常和取消。用合成身份验证 `bearer`、`apiKey`、`defineAuth`，以及配合本地会话接口替身的 `betterAuth` 适配器，检查拒绝时没有写入。Better Auth 服务本身、OAuth、JWT 与第三方 SDK 需要按目标环境单独验证。Node 测试另有隔离的真实 Better Auth 会话和 OAuth 客户端。

## 取消行为

所有已测运行时都能响应显式 Request 信号。TCP 重置能在 workerd、Bun、Deno 中传递给正在等待的工具。Node Fetch 客户端主动取消时，本地 workerd 未可靠触发传入请求的信号，Bun 和 Deno 在同一测试中可触发。请设置有限的工具超时，并把 signal 传给下游操作。较早的兼容日期可查阅 [Cloudflare 的 Request 信号配置](https://developers.cloudflare.com/workers/configuration/compatibility-flags/#enable-requestsignal-for-incoming-requests)。

## 复测步骤

把 workerd 放在 PATH 中，或通过 `WORKERD_BIN` 指定可执行文件。在仓库中执行以下命令。CI 会核验固定版本的 workerd 二进制文件，并复用打包任务产出的同一份压缩包。

```sh
npm ci
npm run test:package -- --out-dir artifacts/release
version=$(node -p 'require("./package.json").version')
npm run test:edge -- --archive "artifacts/release/redbao-better-mcp-$version.tgz" --report edge-report.json
```

测试可选目标时设置 `BUN_BIN`、`DENO_BIN`、`EDGE_VM_MODULE`（已安装的 `@edge-runtime/vm` 包的绝对路径），或让工具能在本地直接解析它们。指定的每个运行时都必须可用。

```sh
npm run test:edge -- --archive "artifacts/release/redbao-better-mcp-$version.tgz" --runtimes node,workerd,bun,deno,vm --report edge-all.json
```
