# better-mcp 使用指南

[快速开始](./quick-start.zh-CN.md) · [API 参考](./api.zh-CN.md) · [插件开发](./plugins.zh-CN.md) · [性能基准](./bench.zh-CN.md) · [升级](./upgrade.zh-CN.md) · [版本路线图与发布验收](./roadmap.zh-CN.md) · [English](./guide.md)

先[用一个文件启动服务](./quick-start.zh-CN.md)，再了解如何[定义工具](#定义工具)、[挂载 HTTP 路由](#挂载-http-路由)和[配置 stdio](#配置-stdio-客户端)。

## 运行仓库示例

使用 Node.js 22.18 及以上版本。包只提供 ESM 构建。建议开启 TypeScript 严格模式，并使用 `NodeNext` 或 `bundler` 模块解析。

```sh
git clone https://github.com/cute-baobao/better-mcp.git
cd better-mcp
npm ci
node examples/local.ts
```

[桌游示例](../examples/mcp.ts) 会在本地调用 `ping`、`add`、`roll` 和 `score`，无需监听端口。运行 `node examples/http.ts` 即可启动 HTTP 服务，MCP 客户端连接 `http://127.0.0.1:3000/mcp`。

## 给编码 Agent 和 CI

[项目 Skill](../.agents/skills/better-mcp/SKILL.md) 和 [AGENTS.md](../AGENTS.md) 提供了开发和验收步骤。在本仓库执行 `npm ci` 后可直接运行下面的命令。

```sh
npm run --silent mcp -- inspect
npm run --silent mcp -- call add --args '{"a":24,"b":18}'
npm run --silent mcp -- cases
```

CLI 会通过 [MCP Test Lab](https://github.com/cute-baobao/mcp-test-lab) 启动一次短期 stdio 会话。它会导入 `examples/mcp.ts`，按真实 MCP 协议发现和调用工具，完成后退出。无需端口、浏览器或模型。加法示例的 `result.content[0].text` 是 `"42"`。

### 在应用中使用

先[安装 better-mcp](./quick-start.zh-CN.md#安装)，再在尚未创建 `mcp.ts` 和 `mcp-cases.json` 的 ESM 项目中运行以下命令。示例会直接导入 Zod。如果之前选择了其他包管理器，请继续用它安装这些依赖。

```sh
npm install zod@4
npm install -D mcp-test-lab@2.1.2
npx --no-install @redbao/better-mcp init
npx --no-install @redbao/better-mcp list tools
npx --no-install @redbao/better-mcp cases
```

`init` 在当前目录创建[示例定义和回归用例](../examples/starter)，保留现有 `AGENTS.md` 并追加一次指引。已有应用可以单独执行 `agent-init` 添加指引。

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
- 需要可视化调试时，在本仓库执行 `npx --no-install mcp-test-lab --config examples/lab.json`，在 stdio 中选择 `tabletop`。同一份 [回归用例](../examples/mcp-cases.json) 也可以用 Test Lab 的 `cases ... --url` 验证本地 HTTP 路由。

### 诊断与生成测试草稿

```sh
npx --no-install @redbao/better-mcp doctor
npx --no-install @redbao/better-mcp validate
npx --no-install @redbao/better-mcp explain add
npx --no-install @redbao/better-mcp export
npx --no-install @redbao/better-mcp generate cases --tool add --out draft.json
```

仅使用可信入口。本地检查会导入模块并执行顶层代码，请把监听端口、启动 stdio 等操作拆到其他文件。诊断子进程隔离标准输出并丢弃启动日志，不能作为安全沙箱。定义和 CLI 应使用同一份已安装的 better-mcp。本地校验受保护定义时不会列出私有工具。要检查指定身份能看到的契约，请用 `--url` 连接有权访问的测试端点。

| 命令 | 结果 |
| --- | --- |
| `doctor` | 检查 Test Lab 安装与入口定义。每项诊断包含稳定代码、位置、严重程度和修复建议。缺少注解只提醒。 |
| `validate` | 校验注册、Schema 和权限配置。本地校验不依赖 Test Lab。`result.importsEntry` 表示是否尝试导入本地入口。使用 `--url` 时只能检查可见契约。 |
| `explain <name>` | 返回 `result.tool`。不存在和无权查看的工具都返回 `TOOL_NOT_FOUND`。 |
| `export` | 通过发现请求返回可见的 `result.tools`。把 JSON 保存到新文件可作为 `diff` 基线。 |
| `generate cases` | 返回 `result.cases`、需要人工填写的 `manual` 路径和 `requiresReview`。用 `--tool` 选择可见工具，`--out` 只创建新的 Test Lab JSON 文件。 |

这五条命令都不会调用业务工具。草稿覆盖正常输入、缺少必填字段、类型错误及未知工具，具体取决于 Schema。生成值仅供参考。先审阅副作用和权限，替换 `<REVIEW>`，再补充断言。比如脚手架生成的 add(1, 1)，可在第一项 `expect` 中加入 `"equals": { "/result/content/0/text": "2" }`。审阅后再在隔离项目执行 `npx --no-install @redbao/better-mcp cases draft.json`。Test Lab 每份文件最多接受 200 个用例。

每条命令的标准输出只有一份 JSON。成功退出 0，校验失败或契约变更退出 1，参数或环境问题退出 2。诊断可能同时给出多项问题，先解决阻塞错误再回放。

## 定义工具

无参工具直接写函数。需要描述、参数校验或上下文时，改用带 `execute` 的对象。拆文件时再用 `defineTool` 保留推导。

下面的示例用 Zod 把字符串转换成它的长度。请先确保项目已安装 `zod@4`。在项目中新建一个子目录，将下面三个文件放在一起，避免覆盖已有的 `mcp.ts`。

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
import { measure } from './tools.ts'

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
```

把调用写在独立文件中，这样 CLI 导入 `mcp.ts` 时就不会执行工具。

```ts
// check.ts
import { mcp } from './mcp.ts'

console.log(await mcp.call('length', { label: 'hello' })) // 5
console.log(await mcp.call('latency')) // { percentile: 70, ms: 128 }
console.log(await mcp.call('source')) // local
await mcp.close()
```

进入存放这三个文件的目录，运行检查。

```sh
node check.ts
```

- 内联工具和 `defineTool` 均支持 `annotations`，可填写 `title`、`readOnlyHint`、`destructiveHint`、`idempotentHint` 和 `openWorldHint`。`tools/list` 仅返回可见工具的标注。标注只给客户端提供提示，访问控制请使用 `scopes`。
- 调用方传入原始值，`execute` 收到经过校验、默认值处理和转换后的值。支持异步校验和转换。所有字段都可选或有默认值时，可以省略整个参数对象。
- Zod 字段表会拒绝未声明的字段。传入已有的 `z.object(...)` 时，保留它原有的字段处理规则。工具发现展示转换前的输入结构。无法生成 JSON Schema 的输入会在注册时报错。
- 参数校验通过后，每次调用单独创建上下文。把 `context` 放在 `tools` 前面，内联工具就能自动推导自定义字段。如果写在后面，可以用包导出的 `BaseContext` 标注回调参数。
- 独立的 `defineTool` 能推导 `ctx.signal` 和可选的 `ctx.request`。需要身份时，使用 `@redbao/better-mcp` 导出的 `AuthenticatedContext<User>` 标注 `execute` 的第二个参数。HTTP 请求可读取请求头和 URL，协议层负责读取请求体。
- 工具名长度为 1 至 128 个字符，支持英文字母、数字、点、连字符和下划线。`constructor` 等对象原型属性名保留。

### 工具执行限制

```ts
import { defineMcp } from '@redbao/better-mcp'

const mcp = defineMcp({
  name: 'inventory',
  tools: {
    list: {
      timeout: 1500,
      concurrency: 3,
      output: { maxBytes: 8192, text: 'Inventory summary' },
      execute: async (_, { signal }) => {
        signal.throwIfAborted()
        return { items: ['pen', 'paper'] }
      },
    },
  },
})
```

三项限制均可选，旧项目无需迁移。数值必须是正整数，配置错误会在注册时抛出。

- `timeout` 的单位为毫秒，最大为 2,147,483,647。从鉴权和参数校验通过、获得执行名额后开始计时，包含上下文初始化、中间件、工具执行和异步结果映射，不含序列化和网络写入。超时会中止工具的 signal 并返回 `TOOL_TIMEOUT`。把 signal 传给下游操作。定时器无法打断同步阻塞代码，也无法回滚已完成的写入。
- `concurrency` 按单个服务实例、单个工具计数。超出并发立即返回 `TOOL_BUSY`。取消或超时后，底层任务退出才释放名额。多进程或多个实例各自计数。
- `output.maxBytes` 按整个成功结果经 JSON.stringify 后的 UTF-8 字节数计算，包括 content 和 structuredContent，不含协议外层、额外元数据及传输封装。`output.text` 可以是字符串或同步摘要函数，只替换文本部分。超限返回 `RESULT_TOO_LARGE`，不截断。该选项限制响应大小，执行和序列化时仍会占用内存。

本地调用失败时抛出带 `code` 的 `ToolError`。开启结果限制后，本地也执行序列化检查，成功时返回中间件处理后的最终值。HTTP 与 stdio 统一返回 `isError: true`，文本内容为相同错误码。客户端取消与关闭服务沿用原有传输行为。

### 中间件

第一次写中间件，可以从[给 ping 打日志](./plugins.zh-CN.md#给-ping-加两行日志)开始。`handle(ctx, next)` 控制是否放行，`extend(ctx)` 给工具添加字段。用 `mapResult(value, ctx)` [改写成功返回值](./plugins.zh-CN.md#读取入参和改写返回值)。

下面把内置插件和自定义中间件组合起来。所有工具共用追踪和审计，只有 `read` 使用限流和计时。

```ts
import { defineMcp, defineMiddleware } from '@redbao/better-mcp'
import { audit, rateLimit, trace } from '@redbao/better-mcp/middleware'

const timing = defineMiddleware({
  extend: () => ({ started: performance.now() }),
  async handle({ tool }, next) {
    try { await next() }
    finally { console.error('finished', tool) }
  },
})

const mcp = defineMcp({
  name: 'observed',
  middleware: [trace(), audit(event => console.error(JSON.stringify(event)))],
  tools: {
    read: {
      middleware: [rateLimit({ limit: 30, windowMs: 60000 }), timing],
      execute: (_, ctx) => ({ trace: ctx.traceId, elapsed: performance.now() - ctx.started }),
    },
  },
})
```

先完成鉴权、权限与输入校验，再取得执行名额、启动超时计时并创建应用上下文。进入顺序为全局中间件、工具中间件、执行函数，退出时顺序相反。用 `try/finally` 清理异常和协作取消。全部退出后再编码结果。

- `extend` 返回普通对象，执行函数可直接读取注入的字段。不同层使用不同字段名。框架忽略对 `user`、`scopes`、`request`、`signal` 的覆盖，普通字段重名会拒绝本次调用。用 `defineMiddleware` 保留字段类型，全局列表建议写在 `tools` 前面。
- 在 `handle` 中调用一次 `await next()`。直接返回会以 `TOOL_REJECTED` 拒绝执行，重复或迟到的调用会抛错。漏写 await 时，执行名额仍会保留到实际工作结束。
- 中间件默认收到工具名、新生成的调用 ID、signal、认证标记、scopes 和浅只读的 `locals` 快照。这些字段中不要放凭据。
- 用 `access: ['input', 'result']` 读取校验后的入参，在 `await next()` 成功后读取结果副本。仅为需要[已验证用户或 HTTP 请求头](./plugins.zh-CN.md#读取用户和-http-请求)的可信插件添加 `'user'` 或 `'request'`。
- `mapResult` 直接接收下游成功值，由内向外依次改写。输出限制检查的是最终结果。
- 可选入口 `/middleware` 无监控 SDK 依赖。`trace()` 注入 `ctx.traceId`。`audit(sink)` 在执行结束时仅记录工具、调用 ID、认证标记、耗时及执行状态，写入异常会被忽略。需要持久审计时请单独接入可靠存储。`rateLimit` 的同一插件实例共享固定窗口，进程之间独立计数。

运行 `npm run example:middleware` 可查看[示例](../examples/middleware.ts)首次执行成功、第二次被拒绝的结果。日志发往 stderr。

## 运行入口

| 用法 | 行为 |
| --- | --- |
| `await mcp.call(name, input?)` | 本地校验并返回中间件处理后的最终值，失败时抛出原始异常 |
| `mcp.fetch(request)` | 接收标准 `Request`，返回 `Promise<Response>`，可直接导出为路由 |
| `mcp.fetchParsed(request, payload)` | 复用中间件已读出的 JSON，执行相同的 HTTP 检查 |
| `await mcp.listen(3000)` | 监听 `127.0.0.1` 的 `/mcp` 路径。传入 `0` 自动选端口，通过 `mcp.url` 获取完整地址 |
| `await mcp.stdio()` | 通过标准输入输出收发 MCP 消息，业务日志请写入 stderr |
| `await mcp.close()` | 关闭实例，向执行中的工具发出取消信号。重新启动时创建新实例 |

只需要 Fetch 接口时，可查看 [Edge 接入与运行时支持矩阵](./edge.zh-CN.md)。

### 挂载 HTTP 路由

在 Next.js App Router 中直接导出处理函数。

```ts
// app/api/mcp/route.ts
import { mcp } from '@/lib/mcp'

export const POST = mcp.fetch
```

HTTP 使用无状态 Streamable HTTP，只接受 POST，其他方法返回 405。请求携带 `Origin` 时须与请求 URL 同源。本地监听还会检查 Host。默认不启用鉴权。工具发现阶段不会执行 `context`。

普通单次 JSON 请求在客户端中断或实例关闭时停止等待，Fetch 处理器返回空的 499。SSE 会结束输出。客户端已经断开时无法再收到响应。工具应把 `ctx.signal` 传给下游操作，已发生的写入不会自动撤销。超过 4 MiB 的请求返回 413，Node 适配器会排空未读内容。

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

### 已解析的请求体

Web 框架的路由中间件已读取或解压 JSON 时，使用 `mcp.fetchParsed(request, payload)` 传入同一请求和它的 JSON 值。框架会按 JSON 规则生成快照并检查 4 MiB 上限，继续执行 Origin、身份、权限、协议和参数校验。请求头和取消信号来自原始请求。对压缩数据，请在宿主解压时也限制输出大小。宿主需要隐藏敏感头时，先在受信任的中间件中完成处理。

只在入口读取一次请求体。尚未读取时，把请求直接交给 `mcp.fetch(request)`。内置适配器会自动复用 Hono 的 JSON 缓存或 Express、Fastify 和 Koa 提供的请求体。

传输层会读取请求体，旧版 SSE 路由也一样。在 `execute` 里从第一个参数读取已校验的工具输入，通过 `ctx.request` 读取请求头和 URL。需要原始字节的校验应由 Web 框架的路由中间件在分发前完成。

### 缩小部署体积

在模块顶层创建一次服务并复用。使用 `import { number } from 'zod'` 这样的具名导入，便于打包器移除未用的校验器。直接执行 `npm ci --omit=dev` 会保留支持完整协议所需的官方 SDK。也可以将 Node 应用和依赖一起打包。以 `init` 创建的 `mcp.ts` 为例，在同一目录添加本地启动文件。

```ts
// start.ts
import { mcp } from './mcp.ts'

await mcp.listen(3000)
console.log(mcp.url)
```

```sh
npm install -D esbuild
npx --no-install esbuild start.ts --bundle --platform=node --target=node22 --format=esm --splitting --minify --out-extension:.js=.mjs --outdir=app
node app/start.mjs
```

这个例子只需将完整的 `app/` 目录部署到 Node.js 22.18+ 环境。动态加载的文件需要一起保留。示例监听本机回环地址。已有 Web 服务时，把 `mcp.fetch` 挂到目标路由，打包自己的启动文件。业务需要的原生模块和数据文件需另行核实。

### HTTP 内存基准

在项目根目录运行 `npm ci` 后，每组测试会在独立进程里运行。默认每 1,000 次报告吞吐、进程 RSS、历史 RSS 峰值和 V8 堆用量，结束后额外记录一次主动回收后的数据。需要对照旧版每 1,000 次回收的行为时使用 `--gc`。

```sh
npm run bench:http
npm run bench:http -- json --calls=1000 --tools=4 --bytes=16384
npm run bench:http -- parsed --calls=10000 --gc
npm run bench
npm run --silent bench -- --baseline v0.0.4 --json > benchmark.json
npm run bench -- --baseline v0.0.4 --calls 12000 --capacity
```

- 统一入口 `npm run bench` 自动构建并汇总六种进程内路径和三种 HTTP 场景。只在干净检出中与受信任的本地祖先标签比较，脚本会临时检出并执行该版本的 npm ci。每轮默认预热 160 次，计量 2,400 次。机器负载波动时可用 `--calls 12000` 延长每轮采样，预热相应增加到 800 次。调用次数须为 16 的正整数倍。可加 `--capacity` 运行 Docker 容量测试，缺省时报告为未运行。无基线时仅报告趋势。有基线时按 HTTP 五轮中位数判定，吞吐下降超过 10%、P95 延迟或峰值 RSS 增长超过 15% 时退出 1，需在相同环境复测。初次请求与首次 SDK 路径耗时另列。
- `bench:report` 在独立进程测量普通、认证和 SDK 进度请求。用 `npm run --silent bench:report -- --baseline ../previous` 与另一个已执行 `npm ci` 的干净 Git 检出交替测试 5 轮。报告包含两份 SHA、延迟和首次请求耗时（毫秒）、吞吐（次/秒）、内存（字节）及预算警告。手动触发 CI 可下载趋势报告。
- 可选容量验证使用本机 Docker、cgroup v2 和 Node 22.18+ 镜像。在已构建的检出运行 `npm run bench:container -- . 900`，以 16 并发持续 15 分钟。脚本只挂载只读的 dist 和 node_modules，使用 128 MiB 上限，端口仅绑定本机。记录的容量只适用于该负载。
- `call` 是本地调用，`sdk` 是原生 SDK 对照。`fetch` 读取旧版 SSE，`json` 读取单次 JSON，`parsed` 复用已解析的请求体，`modern` 发送带协议头和元数据的调用。
- 所有 HTTP 样本都读完响应，不打开网络端口。`--tools` 设置注册工具总数，`--bytes` 指定结果中填充的 ASCII 字节数。对象同时返回文本和结构化内容，实际响应会更大。
- 在 128 MiB 容器中先用真实的工具数、并发度和返回行数验证。可额外对照 `NODE_OPTIONS="--max-old-space-size=48 --max-semi-space-size=2" npm run bench:http -- json`。这些参数只调节 V8 堆，无法限制整个进程。测量时把客户端放到另一个进程，并检查容器的峰值和 OOM 记录。
- `npm run test:package` 在空项目安装压缩包、执行 `init`，再用 esbuild 分包并运行工具。输出的首批字节数只包括静态依赖，总字节数还包含按需加载的传输模块。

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

参见[鉴权与测试指南](../examples/auth/README.zh-CN.md)，包含 Better Auth 会话、[OAuth 和 Hono](../examples/auth/oauth.ts)、API Key、Bearer、JWT、Clerk、Auth.js 和自定义插件。只使用核心包时无需安装这些依赖。

### 框架适配器

使用独立的 ESM 子路径。核心包不安装 Web 框架，也不会加载测试 CLI。配置 `auth` 后，[Hono 示例](../examples/hono.ts) 的挂载方式保持不变，也可以继续使用宿主中间件。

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

stdio 验收只适用于未启用 `auth` 的实例。HTTP 中间件和权限请用 [路由测试](../test/adapters.test.ts) 或 CLI 的 `--url` 验证。

### 配置 stdio 客户端

在仓库中运行 `npm ci` 后，客户端即可启动 [stdio 入口](../examples/stdio.ts)。请替换为实际的绝对路径。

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

- `npm test` 构建代码，检查[类型推导](../type-tests/contract.ts)、编辑器补全、框架路由、CLI 和两种传输，覆盖 `2025-11-25` 和 `2026-07-28` 两个协议版本。
- 构建后执行 `npm run --silent test:lab`，通过 stdio 回放桌游用例。Hono 路由测试会通过 HTTP 复用相同用例。
- `npm run test:auth` 生成临时身份，使用本地 Better Auth 和 MCP Test Lab 测试登录、权限变化、过期、撤销及 OAuth 授权码流程，无需线上账号。
- `npm run test:package` 将打包文件安装到临时 ESM 项目，先验证核心无需框架依赖，再装入可选依赖并运行模板 CLI。

## 版本发布

[CI](../.github/workflows/ci.yml) 会在 PR 和推送到 `main` 时自动运行，覆盖 Node 22.18、24 和 26。以 `Dev checkpoint ` 开头的附注标签推送时仅验收。合入 main 后由维护者按发布指南手动选择该标签发布。已在 main 上的普通稳定版本标签会触发[发布流程](../.github/workflows/publish.yml)。流程会复跑 CI，检查提交已进入 `main`，核对标签和 `package.json` 版本，通过 npm Trusted Publishing 发布验收过的压缩包，并比对注册表里的完整性校验值。详见[维护者指南](./releasing.zh-CN.md)。
