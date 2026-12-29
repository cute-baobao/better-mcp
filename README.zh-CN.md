# better-mcp

[English](./README.md) · [npm](https://www.npmjs.com/package/@redbao/better-mcp) · [CI](https://github.com/cute-baobao/better-mcp/actions/workflows/ci.yml) · [MIT](./LICENSE)

用一个 TypeScript 对象定义 MCP 工具。同一份定义可以在测试里直接调用，也可以挂到现有 HTTP 路由，或通过 stdio 交给本地客户端。

```ts
import { defineMcp } from '@redbao/better-mcp'
import { z } from 'zod'

export const mcp = defineMcp({
  name: 'demo',
  tools: {
    ping: () => 'pong',
    add: {
      input: { a: z.number(), b: z.number() },
      execute: ({ a, b }) => a + b,
    },
  },
})

const total = await mcp.call('add', { a: 2, b: 3 }) // 5，推导为 number
```

工具名只写在 `tools` 的键上。调用 `mcp.call` 时，编辑器会提示可用的工具名和参数，并推导返回类型。

## 运行示例

使用 Node.js 22.18 及以上版本。包只提供 ESM 构建。建议开启 TypeScript 严格模式，并使用 `NodeNext` 或 `bundler` 模块解析。

```sh
git clone https://github.com/cute-baobao/better-mcp.git
cd better-mcp
npm ci
node examples/local.ts
```

[桌游示例](./examples/mcp.ts) 会在本地调用 `ping`、`add`、`roll` 和 `score`，无需监听端口。运行 `node examples/http.ts` 即可启动 HTTP 服务，MCP 客户端连接 `http://127.0.0.1:3000/mcp`。

### 在其他项目安装

请安装 [`@redbao/better-mcp`](https://www.npmjs.com/package/@redbao/better-mcp)。无作用域的 `better-mcp` 属于其他项目。安装后的命令名仍是 `better-mcp`。

```sh
npm install @redbao/better-mcp zod@4
```

在使用方项目中执行 `npm ci --omit=dev` 部署生产服务。只在运行 CLI 的项目中把 MCP Test Lab 装为开发依赖。0.0.1 还把它声明为可选 peer，npm 可能会保留它及客户端依赖。如果仍在使用 0.0.1，且应用可以省略**所有可选依赖**，可用 `npm ci --omit=dev --omit=optional`。

### 安装 Agent Skill（可选）

在你的项目根目录运行以下命令，安装 [better-mcp Skill](./.agents/skills/better-mcp/SKILL.md)。它会指导编码 Agent 定义、挂载和测试 MCP 工具。

```sh
npx skills add cute-baobao/better-mcp --skill better-mcp
```

## 给编码 Agent 和 CI

[项目 Skill](./.agents/skills/better-mcp/SKILL.md) 和 [AGENTS.md](./AGENTS.md) 提供了开发和验收步骤。在本仓库执行 `npm ci` 后可直接运行下面的命令。

```sh
npm run --silent mcp -- inspect
npm run --silent mcp -- call add --args '{"a":24,"b":18}'
npm run --silent mcp -- cases
```

CLI 会通过 [MCP Test Lab](https://github.com/cute-baobao/mcp-test-lab) 启动一次短期 stdio 会话。它会导入 `examples/mcp.ts`，按真实 MCP 协议发现和调用工具，完成后退出。无需端口、浏览器或模型。加法示例的 `result.content[0].text` 是 `"42"`。

### 在应用中使用

先按上面的方式安装本项目的包，再按需安装测试工具。在一个已有的 ESM 项目中运行以下命令。

```sh
npm install -D mcp-test-lab@^2.1.2
npx --no-install @redbao/better-mcp init
npx --no-install @redbao/better-mcp list tools
npx --no-install @redbao/better-mcp cases
```

`init` 在当前目录创建 [示例定义和回归用例](./examples/starter)，保留现有 `AGENTS.md` 并追加一次指引。已有 `mcp.ts` 或 `mcp-cases.json` 时，它会停止写入。已有应用可以单独执行 `agent-init` 添加指引。

```sh
npx --no-install @redbao/better-mcp inspect
npx --no-install @redbao/better-mcp snapshot > before.json
# 修改工具后，检查新增、删除和变化的工具
npx --no-install @redbao/better-mcp diff before.json
```

- 默认入口是当前目录的 `mcp.ts`，支持具名导出 `mcp` 或默认导出。`--entry` 可指定 Node 能直接导入的 TS 或 ESM 文件。导入会执行顶层代码，请只加载可信模块，把 `listen()` 和 `stdio()` 放在独立入口。
- `inspect` 和 `list tools` 只读取公开信息。`call` 在调用前按输入结构校验参数，`--args -` 从 stdin 读取 JSON。`cases [文件]` 默认回放入口同目录的 `mcp-cases.json`，可直接发送错误参数验证异常分支。先检查用例是否会产生副作用。
- 每条命令向 stdout 写入一份 JSON。退出码 `0` 表示成功，`1` 表示执行、断言失败或发现工具变化，`2` 表示参数或环境错误。`diff` 比较工具名、描述、输入结构等公开字段，不执行工具。行为变化请用 `cases` 检查。
- 可以通过 `--protocol legacy|modern|auto` 选择协议，`--timeout 5000` 设置每次操作的超时毫秒数。工具的返回值可能包含敏感信息。
- 需要可视化调试时，在本仓库执行 `npx --no-install mcp-test-lab --config examples/lab.json`，在 stdio 中选择 `tabletop`。同一份 [回归用例](./examples/mcp-cases.json) 也可以用 Test Lab 的 `cases ... --url` 验证本地 HTTP 路由。

## 定义工具

无参工具直接写函数。需要描述、参数校验或上下文时，改用带 `execute` 的对象。拆文件时再用 `defineTool` 保留推导。

```ts
// tools.ts
import { defineTool } from '@redbao/better-mcp'
import { z } from 'zod'

export const measure = defineTool({
  description: '计算标签长度',
  annotations: { readOnlyHint: true, openWorldHint: false },
  input: { label: z.string().transform(s => s.length) },
  execute: ({ label }) => label, // number
})
```

```ts
// mcp.ts
import { defineMcp } from '@redbao/better-mcp'
import { z } from 'zod'
import { measure } from './tools.js'

function getLatency({ percentile }: { percentile: number }) {
  return { percentile, ms: 128 } // 示例数据
}

export const mcp = defineMcp({
  name: 'metrics',
  context: ({ request }) => ({ source: request ? 'http' : 'local' }),
  tools: {
    length: measure,
    latency: {
      input: z.object({ percentile: z.number().min(0).max(100).default(70) }),
      execute: getLatency,
    },
    source: { execute: (_, ctx) => ctx.source },
  },
})

await mcp.call('length', { label: 'hello' }) // 5
await mcp.call('latency')                   // { percentile: 70, ms: 128 }
await mcp.call('source')                    // 'local'
```

- 内联工具和 `defineTool` 均支持 `annotations`，可填写 `title`、`readOnlyHint`、`destructiveHint`、`idempotentHint` 和 `openWorldHint`。`tools/list` 仅返回可见工具的标注。标注只给客户端提供提示，访问控制请使用 `scopes`。
- 调用方传入原始值，`execute` 收到经过校验、默认值处理和转换后的值。支持异步校验和转换。所有字段都可选或有默认值时，可以省略整个参数对象。
- Zod 字段表会拒绝未声明的字段。传入已有的 `z.object(...)` 时，保留它原有的字段处理规则。工具发现展示转换前的输入结构。无法生成 JSON Schema 的输入会在注册时报错。
- 参数校验通过后，每次调用单独创建上下文。把 `context` 放在 `tools` 前面，内联工具就能自动推导自定义字段。如果写在后面，可以用包导出的 `BaseContext` 标注回调参数。
- 独立的 `defineTool` 能推导 `ctx.signal` 和可选的 `ctx.request`。需要身份时，使用 `@redbao/better-mcp` 导出的 `AuthenticatedContext<User>` 标注 `execute` 的第二个参数。HTTP 请求可读取请求头和 URL，协议层负责读取请求体。
- 工具名长度为 1 至 128 个字符，支持英文字母、数字、点、连字符和下划线。`constructor` 等对象原型属性名保留。

## 运行入口

| 用法 | 行为 |
| --- | --- |
| `await mcp.call(name, input?)` | 本地校验并返回原始值，失败时抛出原始异常 |
| `mcp.fetch(request)` | 接收标准 `Request`，返回 `Promise<Response>`，可直接导出为路由 |
| `await mcp.listen(3000)` | 监听 `127.0.0.1` 的 `/mcp` 路径。传入 `0` 自动选端口，通过 `mcp.url` 获取完整地址 |
| `await mcp.stdio()` | 通过标准输入输出收发 MCP 消息，业务日志请写入 stderr |
| `await mcp.close()` | 关闭实例，向执行中的工具发出取消信号。重新启动时创建新实例 |

### 挂载 HTTP 路由

在 Next.js App Router 中直接导出处理函数。

```ts
// app/api/mcp/route.ts
import { mcp } from '@/lib/mcp'

export const POST = mcp.fetch
```

HTTP 使用无状态 Streamable HTTP，只接受 POST，其他方法返回 405。请求携带 `Origin` 时须与请求 URL 同源。本地监听还会检查 Host。默认不启用鉴权。工具发现阶段不会执行 `context`。

### 单次 JSON 响应

默认情况下，旧协议要求 `Accept: application/json, text/event-stream`，并用 SSE 返回结果。若旧版 JSON-RPC 客户端使用 `response.json()`，可在服务端显式启用 JSON 模式。

```ts
import { defineMcp } from '@redbao/better-mcp'

const mcp = defineMcp({
  name: 'counter',
  http: { responseMode: 'json' },
  tools: { read: () => ({ count: 0 }) },
})

const response = await mcp.fetch(new Request('http://localhost/mcp', {
  method: 'POST',
  headers: { 'content-type': 'application/json', accept: 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'read' } }),
}))
if (!response.ok) throw new Error(`HTTP ${response.status}`)
if (response.status !== 202) {
  const message = await response.json()
  if (message.error) throw new Error(message.error.message)
  console.log(message.result.structuredContent) // { count: 0 }
}
await mcp.close()
```

旧协议下，该模式也接受未设置 `Accept` 或使用 `*/*` 的 POST 请求。通知可能返回空的 202 响应，此时跳过 JSON 解析。新协议仍校验消息中的协议元数据和对应请求头。JSON 模式会丢弃调用过程中的通知，需要进度更新时请保留默认模式。订阅仍使用 SSE。

旧协议的批量请求即使只有一条需要回复，成功的 JSON 响应仍是数组。全部是通知时返回空的 202 响应，空请求数组返回 400。

### HTTP 内存基准

在仓库中执行 `npm ci` 后运行 `npm run bench:http`。脚本在独立进程中分别运行 1 万次本地调用、原生 SDK 请求、默认 Fetch 请求和 JSON 模式请求。每次读完响应，每 1,000 次回收垃圾后记录 RSS 和堆用量。HTTP 测试使用旧协议 POST，不经过网络。

小内存容器可对照运行 `node --expose-gc --max-old-space-size=48 --max-semi-space-size=2 scripts/bench-http.ts fetch`。这些参数只调整 V8 堆空间，RSS 仍可能超出该数值。缩小堆之前，请用实际并发量和响应大小压测。多个请求复用同一个处理器。仅在可信且无需 HTTP 鉴权的本地场景使用 `call`。

### 可选鉴权

已有 Better Auth 实例时，给 `defineMcp` 传入 `auth` 即可保护整个 HTTP 端点。只需要登录时可直接写 `auth: betterAuth(auth)`。要按权限开放工具，可从自己的权限表读取当前用户的授权。

```ts
import { defineMcp } from '@redbao/better-mcp'
import { betterAuth } from '@redbao/better-mcp/better-auth'
import { auth, permissionsFor } from './auth.ts'

export const mcp = defineMcp({
  name: 'notes',
  auth: betterAuth(auth, { scopes: ({ user }) => permissionsFor(user.id) }),
  tools: {
    profile: {
      scopes: ['notes:read'],
      execute: (_, ctx) => ({ id: ctx.user.id, name: ctx.user.name }),
    },
  },
})
```

- 每次 HTTP 请求都会重新验证身份。凭据缺失、无效或会话已过期时返回 401。所有工具都需要登录，包括没有声明 `scopes` 的工具。
- `requiredScopes` 限制整个端点，工具的 `scopes` 必须全部满足。未授权的工具不会出现在列表里，直接调用会在参数校验和业务逻辑之前返回 403。工具还需根据 `ctx.user` 检查具体数据的归属。
- 声明工具权限却未配置鉴权时，注册会失败。启用 `auth` 后只开放 HTTP，`mcp.call()` 和 `mcp.stdio()` 均不可用。请用 `mcp.fetch()` 或 `better-mcp --url <地址> inspect` 验证。

参见[鉴权与测试指南](./examples/auth/README.zh-CN.md)，包含 Better Auth 会话、[OAuth 和 Hono](./examples/auth/oauth.ts)、API Key、Bearer、JWT、Clerk、Auth.js 和自定义插件。只使用核心包时无需安装这些依赖。

### 框架适配器

使用独立的 ESM 子路径。核心包不安装 Web 框架，也不会加载测试 CLI。配置 `auth` 后，[Hono 示例](./examples/hono.ts) 的挂载方式保持不变，也可以继续使用宿主中间件。

```ts
import { Hono } from 'hono'
import { toHonoHandler } from '@redbao/better-mcp/hono'
import { mcp } from './mcp.ts'

const app = new Hono()
app.all('/mcp', toHonoHandler(mcp))
export default app
```

| 环境 | 导入路径 | 挂载方式 |
| --- | --- | --- |
| Hono 4 / 5 | `@redbao/better-mcp/hono` | `app.all('/mcp', toHonoHandler(mcp))` |
| Express | `@redbao/better-mcp/express` | `app.all('/mcp', toExpressHandler(mcp))` |
| Fastify | `@redbao/better-mcp/fastify` | `app.all('/mcp', toFastifyHandler(mcp))` |
| Koa | `@redbao/better-mcp/koa` | `router.all('/mcp', toKoaHandler(mcp))` |
| Next.js App Router | `@redbao/better-mcp/next-js` | `export const { GET, POST, DELETE } = toNextJsHandler(mcp)` |
| Nuxt | `@redbao/better-mcp/nuxt` | 在 `server/api/mcp.ts` 中写 `export default toNuxtHandler(mcp)` |
| Node.js HTTP | `@redbao/better-mcp/node` | `createServer(toNodeHandler(mcp))`，由宿主限制路径和 Host |

请使用项目自己的框架版本。Nuxt 适配器需要可解析的 `h3` 1.15.11+ 或 2.x。Hono 支持中间件通过 `c.req.json()` 缓存请求体。直接读完 `c.req.raw` 后无法恢复请求体。Express 可在 `express.json()` 前后挂载。Koa 负责写回流，客户端中断时可能通过应用的 `error` 事件报告 `ERR_STREAM_PREMATURE_CLOSE`。

stdio 验收只适用于未启用 `auth` 的实例。HTTP 中间件和权限请用 [路由测试](./test/adapters.test.ts) 或 CLI 的 `--url` 验证。

### 配置 stdio 客户端

在仓库中运行 `npm ci` 后，客户端即可启动 [stdio 入口](./examples/stdio.ts)。请替换为实际的绝对路径。

```json
{
  "mcpServers": {
    "tabletop": {
      "command": "node",
      "args": ["/absolute/path/to/better-mcp/examples/stdio.ts"]
    }
  }
}
```

## 返回值与错误

| JavaScript 返回值 | MCP 结果 |
| --- | --- |
| 字符串、数字、布尔值、`null` | 文本 |
| JSON 对象 | `structuredContent` 和 JSON 文本 |
| 数组 | `structuredContent: { items: [...] }` 和原数组的 JSON 文本 |
| `undefined` | 空内容 |
| Promise | 等待完成，按同样规则转换 |

通过 MCP 返回的数据应能序列化为 JSON。输入校验失败会返回带有字段信息的工具错误。执行或序列化失败时只返回通用错误，避免泄露内部信息。未知工具返回协议错误。在本地使用 `mcp.call` 可查看原始异常。

## 开发验证

- `npm test` 构建代码，检查[类型推导](./type-tests/contract.ts)、编辑器补全、框架路由、CLI 和两种传输，覆盖 `2025-11-25` 和 `2026-07-28` 两个协议版本。
- 构建后执行 `npm run --silent test:lab`，通过 stdio 回放桌游用例。Hono 路由测试会通过 HTTP 复用相同用例。
- `npm run test:auth` 生成临时身份，使用本地 Better Auth 和 MCP Test Lab 测试登录、权限变化、过期、撤销及 OAuth 授权码流程，无需线上账号。
- `npm run test:package` 将打包文件安装到临时 ESM 项目，先验证核心无需框架依赖，再装入可选依赖并运行模板 CLI。

## 版本发布

[CI](./.github/workflows/ci.yml) 会在 PR 和推送到 `main` 时自动运行，覆盖 Node 22.18、24 和 26。推送 `v0.0.2` 这样的稳定版本标签会触发[发布流程](./.github/workflows/publish.yml)。流程会复跑 CI，检查提交已进入 `main`，核对标签和 `package.json` 版本，通过 npm Trusted Publishing 发布验收过的压缩包，并比对注册表里的完整性校验值。详见[维护者指南](./RELEASING.md)。
