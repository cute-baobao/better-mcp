# better-mcp

[English](./README.md) · 0.0.1 · [MIT](./LICENSE)

用一个 TypeScript 对象定义 MCP 工具。同一份定义可以在测试里直接调用，也可以挂到现有 HTTP 路由，或通过 stdio 交给本地客户端。

```ts
import { defineMcp } from 'better-mcp'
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

使用 Node.js 22.18 及以上版本和 ESM。建议开启 TypeScript 严格模式。

```sh
git clone https://github.com/cute-baobao/better-mcp.git
cd better-mcp
npm ci
node examples/local.ts
```

[桌游示例](./examples/mcp.ts) 会在本地调用 `ping`、`add`、`roll` 和 `score`，无需监听端口。运行 `node examples/http.ts` 即可启动 HTTP 服务，MCP 客户端连接 `http://127.0.0.1:3000/mcp`。

### 在其他项目安装

**npm 上已有同名同版本的其他包。** 请从这个仓库打包安装。

```sh
# 在 better-mcp 目录执行
npm pack

# 在你的应用目录执行，替换为上一步生成的文件路径
npm install /path/to/better-mcp-0.0.1.tgz zod@4
```

## 定义工具

无参工具直接写函数。需要描述、参数校验或上下文时，改用带 `execute` 的对象。拆文件时再用 `defineTool` 保留推导。

```ts
// tools.ts
import { defineTool } from 'better-mcp'
import { z } from 'zod'

export const measure = defineTool({
  description: '计算标签长度',
  input: { label: z.string().transform(s => s.length) },
  execute: ({ label }) => label, // number
})
```

```ts
// mcp.ts
import { defineMcp } from 'better-mcp'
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

- 调用方传入原始值，`execute` 收到经过校验、默认值处理和转换后的值。支持异步校验和转换。所有字段都可选或有默认值时，可以省略整个参数对象。
- Zod 字段表会拒绝未声明的字段。传入已有的 `z.object(...)` 时，保留它原有的字段处理规则。工具发现展示转换前的输入结构。无法生成 JSON Schema 的输入会在注册时报错。
- 参数校验通过后，每次调用单独创建上下文。把 `context` 放在 `tools` 前面，内联工具就能自动推导自定义字段。如果写在后面，可以用包导出的 `BaseContext` 标注回调参数。
- 独立的 `defineTool` 能推导 `ctx.signal` 和可选的 `ctx.request`。只有 HTTP 调用提供请求，可读取请求头和 URL，协议层负责读取请求体。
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

HTTP 使用无状态 Streamable HTTP，只接受 POST，其他方法返回 405。请求携带 `Origin` 时须与请求 URL 同源。本地监听还会检查 Host。**首版不内置鉴权。** 暴露私有工具时，请在调用 `mcp.fetch` 之前检查访问权限。工具发现阶段不会执行 `context`。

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

运行 `npm test` 构建安装包代码、检查[类型断言](./type-tests/contract.ts)，并验证本地调用、Fetch、真实回环 HTTP 以及 stdio 子进程。传输测试使用官方 MCP 客户端，覆盖 `2025-11-25` 和 `2026-07-28` 两个协议版本。
