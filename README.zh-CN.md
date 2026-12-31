# better-mcp

[English](./README.md) · [中文文档](https://cute-baobao.github.io/better-mcp/zh/) · [快速开始](./docs/quick-start.zh-CN.md) · [API 参考](./docs/api.zh-CN.md) · [使用指南](./docs/guide.zh-CN.md) · [升级](./docs/upgrade.zh-CN.md) · [框架性能对比](./docs/comparison.zh-CN.md) · [npm](https://www.npmjs.com/package/@redbao/better-mcp) · [CI](https://github.com/cute-baobao/better-mcp/actions/workflows/ci.yml) · [MIT](./LICENSE)

几行 TypeScript 就能[启动一个 MCP 服务](./docs/quick-start.zh-CN.md)。同一套工具可以直接在测试里调用、挂到 HTTP 路由，也可以通过 stdio 连接客户端。

## 安装

使用 Node.js 22.18+、ESM 和 TypeScript 严格模式。模块解析选择 NodeNext 或 bundler。npm 包名是 **@redbao/better-mcp**，无前缀的同名包属于其他项目。

```sh
npm install @redbao/better-mcp zod@4
```

```ts
// mcp.ts
import { defineMcp } from '@redbao/better-mcp'
import { number } from 'zod'

export const mcp = defineMcp({
  name: 'calculator',
  tools: {
    ping: () => 'pong',
    add: {
      input: { a: number(), b: number() },
      execute: ({ a, b }) => a + b,
    },
  },
})
```

## 运行入口

对象的键就是工具名。编辑器会补全工具名、检查原始参数并推导返回类型。把启动逻辑放到单独的文件里，测试和 CLI 就可以直接导入定义，无需启动监听。

```ts
import { mcp } from './mcp.ts'

const total = await mcp.call('add', { a: 2, b: 3 }) // 5
await mcp.listen(3000)
console.log(mcp.url) // http://127.0.0.1:3000/mcp
```

| 目标 | 调用方式 |
| --- | --- |
| 本地调用 | `await mcp.call('ping')` |
| 挂载 Web 路由 | `export const POST = mcp.fetch` |
| 复用中间件已解析的请求体 | `await mcp.fetchParsed(request, payload)` |
| 自动选择本地可用端口 | `await mcp.listen(0)` 后读取 `mcp.url` |
| 通过 stdio 提供服务 | `await mcp.stdio()`，日志写到 stderr |
| 取消任务并释放资源 | `await mcp.close()` |

用 [`defineTool` 和上下文](./docs/guide.zh-CN.md#定义工具) 复用工具。字段映射会拒绝未知字段，传入 Zod 对象时保留它自己的处理规则。默认值、校验和异步转换都在 `execute` 前执行。`readOnlyHint` 等注解用于向客户端说明意图，权限需要单独校验。

## HTTP

每条路由创建一次服务并复用。无状态处理器接受 POST，拒绝跨来源请求。可以使用宿主中间件或[鉴权插件](./examples/auth/README.zh-CN.md)。配置鉴权后仅支持 HTTP，每个工具的权限范围同时控制可见性和执行权限。

请求体还没读时，直接用 `mcp.fetch(request)`。如果中间件已把请求解析成 JSON，`fetchParsed` 可以复用原请求头和取消信号，省去重建请求流的开销。规范化后的 JSON 上限是 4 MiB。传输层会读取请求体，工具中直接使用已校验的参数。[框架适配器](./docs/guide.zh-CN.md#框架适配器) 支持 Hono、Express、Fastify、Koa、Next.js、Nuxt 和 Node HTTP。

### 单次 JSON 响应

旧版协议默认需要 `Accept: application/json, text/event-stream`，以 SSE 接收结果。如果客户端使用 `response.json()`，在定义服务时开启 JSON 模式。

```ts
const counters = defineMcp({
  name: 'counters',
  http: { responseMode: 'json' },
  tools: { read: () => ({ count: 0 }) },
})
```

旧版 POST 在 JSON 模式下也接受 `application/json`、`*/*` 或缺省的 Accept 头。批量请求即使只有一条回复也保留数组。通知可能返回空的 202，读取 JSON 前先检查状态码。现代协议仍需有效的元数据和匹配的请求头。需要中途进度通知时使用默认模式。

### 读取入参和改写返回值

从 0.1.1 起，在[中间件](./docs/plugins.zh-CN.md#读取入参和改写返回值)里声明 `access: ['input', 'result']`。进入 `handle(ctx, next)` 先用 `ctx.input` 读校验后的入参，等 `await next()` 成功后用 `ctx.result` 读结果。加上 `mapResult(value) { return { total: value } }` 就能把 `42` 改成 `{ total: 42 }`。省略映射函数会保留原值。

只给可信的中间件开通[已验证用户和 HTTP 请求头](./docs/plugins.zh-CN.md#读取用户和-http-请求)，避免把凭据写入日志。

### 可选扩展

用[中间件](./docs/plugins.zh-CN.md)做追踪和调用拦截，用[执行限制](./docs/guide.zh-CN.md#工具执行限制)控制资源。只需要 Fetch 的运行时可以选用 [Edge 入口](./docs/edge.zh-CN.md)。更换运行时前先核对 [0.1.x 兼容性矩阵](./docs/upgrade.zh-CN.md#兼容性矩阵)。

## 返回值与错误

本地调用成功时返回中间件处理后的最终值，失败时抛出异常。通过 MCP 返回对象时，结果同时包含文本与 `structuredContent`。数组会包装为 `{ items: [...] }`，标量返回文本，`undefined` 返回空内容。输入校验会提示出错字段，执行和序列化错误会隐藏内部细节。

## 给编码 Agent 和 CI

将 [MCP Test Lab](https://github.com/cute-baobao/mcp-test-lab) 装为开发依赖，在 `mcp.ts` 所在目录运行以下命令。

```sh
npm install -D mcp-test-lab@^2.1.2
npx --no-install @redbao/better-mcp inspect
npx --no-install @redbao/better-mcp call add --args '{"a":24,"b":18}'
npx --no-install @redbao/better-mcp snapshot > before.json
npx --no-install @redbao/better-mcp diff before.json
```

新项目可执行 `npx --no-install @redbao/better-mcp init` 创建工具、用例和 Agent 指引。只需指引时用 `agent-init`。执行 `npx --no-install @redbao/better-mcp cases` 回放模板用例。生产环境使用 `npm ci --omit=dev`。

### 安装 Agent Skill（可选）

在项目根目录执行以下命令，安装 [better-mcp Skill](./.agents/skills/better-mcp/SKILL.md)。

```sh
npx skills add cute-baobao/better-mcp --skill better-mcp
```

## 开发验证

在仓库里依次运行 `npm ci`、`npm test` 和 `npm run --silent test:lab`。执行 `npm run bench` 统一测试六条进程内路径和三个 HTTP 场景，详见[标签对比和 128 MiB 容量测试](./docs/bench.zh-CN.md)。也可以查看[七种场景的对比](./docs/comparison.zh-CN.md)和[每轮数据](./docs/benchmarks/0.1.0.json)。

[中英文文档站](https://cute-baobao.github.io/better-mcp/zh/)使用 VitePress，依赖独立安装。在仓库根目录用 pnpm 11.7.0 运行以下命令，打开终端显示的地址，中文入口在 `/better-mcp/zh/`。

```sh
pnpm --dir docs/site install --frozen-lockfile --ignore-scripts
npm run docs:build
pnpm --dir docs/site preview
```

CI 与 npm 发布流程见[维护者指南](./docs/releasing.zh-CN.md)。
