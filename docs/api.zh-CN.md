# API 参考

[English](./api.md) · [快速开始](./quick-start.zh-CN.md) · [使用指南](./guide.zh-CN.md)

用 `defineMcp` 创建服务，用 `defineTool` 把可复用的工具定义放在独立模块里。实例可用的方法取决于导入入口和认证配置。

| 入口 | 可用方法 |
| --- | --- |
| `@redbao/better-mcp`，未配置 `auth` | `call`、`fetch`、`fetchParsed`、`listen`、`stdio`、`close` |
| `@redbao/better-mcp`，已配置 `auth` | `fetch`、`fetchParsed`、`listen`、`close` |
| [`@redbao/better-mcp/edge`](./edge.zh-CN.md) | `fetch`、`fetchParsed`、`close` |

## defineMcp

`defineMcp(config)` 会立即检查配置并注册工具。你可以稍后再启动 HTTP 或 stdio。将下面的代码保存为 `hello.ts`，后面的实例方法示例都会用到它。

```ts
import { defineMcp } from '@redbao/better-mcp'

export const mcp = defineMcp({
  name: 'hello',
  tools: { ping: () => 'pong' },
})
```

| 选项 | 作用 |
| --- | --- |
| `name` | 必填，服务名称不能为空。 |
| `tools` | 必填，对象的键就是客户端看到的工具名。无参数工具可以直接写成函数。 |
| `version` | 客户端看到的服务版本，默认值为 `'0.0.1'`。 |
| `context` | 为每次通过参数校验的调用创建上下文。写在 `tools` 前面，TypeScript 就能为内联工具推导字段类型。 |
| `middleware` | 全局中间件先于工具自己的中间件执行。参见[中间件示例](./plugins.zh-CN.md)。 |
| `auth` | 在发现或调用工具前验证 HTTP 请求。参见[认证接入](../examples/auth/README.zh-CN.md)。 |
| `http.responseMode` | 默认为 `'auto'`。旧协议客户端如果只读取 JSON 结果、不需要中间通知，可选 `'json'`。 |

## defineTool

`defineTool(spec)` 可以保留独立工具定义的类型信息。注册时，由 `tools` 中的键决定工具名。名称长度为 1–128 个字符，可包含 ASCII 字母、数字、下划线、点和连字符。不能使用 `constructor` 等 `Object.prototype` 中已有的名称。

下面的示例可以单独运行。调用方传入字符串，Zod 将它转换成数字，TypeScript 推导出返回值类型为 `{ doubled: number }`。

先运行 `npm install zod@4`，然后将下列代码保存为 `double.ts`。

```ts
import { defineMcp, defineTool } from '@redbao/better-mcp'
import { z } from 'zod'

const double = defineTool({
  input: { value: z.string().regex(/^\d+$/).transform(Number) },
  execute: ({ value }) => ({ doubled: value * 2 }),
})

const mcp = defineMcp({ name: 'math', tools: { double } })
const result = await mcp.call('double', { value: '21' })
console.log(result.doubled) // 42
await mcp.close()
```

| 字段 | 作用 |
| --- | --- |
| `execute(input, ctx)` | 必填。接收解析后的输入，可通过 `ctx.signal` 响应取消。只有 HTTP 调用才有 `ctx.request`。支持返回 Promise。 |
| `input` | 用 Zod 字段映射时会拒绝未知字段。传入 Zod 对象时，沿用该对象的处理规则。工具发现展示转换前的输入结构。 |
| `description`、`annotations` | 向客户端说明工具用途。注解仅提供提示，不授予权限。 |
| `scopes` | 需要配置 `auth`。调用方必须具备列出的全部权限，才能发现和执行该工具。 |
| `middleware` | 仅对这个工具生效的中间件。 |
| `timeout` | 正整数，单位为毫秒。从输入校验通过后开始计时，包含创建上下文的时间。 |
| `concurrency` | 单个实例上该工具同时运行的调用数上限。超时后，任务实际结束才会释放名额。 |
| `output` | 配置时必须提供 `maxBytes`，按 UTF-8 字节数限制工具结果。可用 `text` 替换文本部分，保留结构化数据。 |

## defineMiddleware

`defineMiddleware({ access, extend, handle, mapResult })` 保留中间件的类型。至少提供一个回调，`access` 可选。把返回的对象放进服务的 `middleware` 数组，或只放到指定工具的 `middleware` 数组里。

| 回调 | 何时使用 |
| --- | --- |
| `handle(ctx, next)` | 调用一次 `await next()` 放行并等待下一层，或直接返回让调用以 `TOOL_REJECTED` 失败。`next` 的类型是 `() => Promise<void>`。 |
| `extend(ctx)` | 返回普通对象或解析为普通对象的 Promise。新增字段在本层 `handle` 和后续中间件的 `ctx.locals` 中可读，工具直接从 `ctx` 读取，例如 `ctx.greeting`。 |
| `mapResult(value, ctx)` | 返回新的成功值或解析为该值的 Promise。本层 `handle` 结束后执行，内层先改、外层后改，最后才检查输出限制并编码。返回 `undefined` 也会替换结果。要保留原值，请写 `return value`。 |

`MiddlewareContext` 默认提供 `tool`、`invocationId`、`signal`、`authenticated`、`scopes` 和 `locals`。各层可按需选择[额外字段](./plugins.zh-CN.md#ctx-能拿到什么)。

- `access: ['input', 'result']` 让你用 `ctx.input` 读取校验后的入参，在 `handle` 中等 `await next()` 成功后用 `ctx.result` 读取下游结果。参见[读取入参和改写返回值](./plugins.zh-CN.md#读取入参和改写返回值)。
- `access: ['user', 'request']` 可在有相应数据时[读取用户和 HTTP 请求](./plugins.zh-CN.md#读取用户和-http-请求)。请求头是独立副本，请求体为空。不要把凭据写入日志。
- 入参、用户和结果快照通过 `structuredClone` 复制。即使省略 `access`，`mapResult` 也直接接收下游成功值，类型为 `unknown`，使用前请检查类型。调用失败时会跳过后续映射。

## mcp.call

`await mcp.call(name, input?)` 在本地校验输入，返回经过各层 `mapResult` 处理的最终 JavaScript 值。TypeScript 会检查工具名和参数，并推导最外层映射函数的返回类型。工具接受空对象时，可以省略输入。配置了 `output` 时，本地结果也要通过序列化和大小检查。

```ts
import { mcp } from './hello.ts'

console.log(await mcp.call('ping')) // pong
await mcp.close()
```

## mcp.fetch

`mcp.fetch(request)` 返回 `Promise<Response>`。可以把它直接挂到 POST 路由上。例如，在支持按 HTTP 方法名导出处理函数的框架中，路由模块只需两行代码。

```ts
import { mcp } from './hello.ts'

export const POST = mcp.fetch
```

如果 Web 框架的路由中间件已经读取了 JSON 请求体，请把原请求和解析结果传给 `mcp.fetchParsed(request, parsedBody)`。两种方法都会检查来源、认证和 4 MiB 请求体上限。

默认模式下，旧协议客户端应发送 `Content-Type: application/json` 和 `Accept: application/json, text/event-stream`。调用成功时返回 SSE 流。解码前先看响应的内容类型。通知请求可能返回空的 HTTP 202 响应。

## mcp.listen

`await mcp.listen(port)` 在 `127.0.0.1` 上监听 `/mcp` 路径。传入 `0` 可以让系统分配空闲端口，启动完成后读取 `mcp.url` 获取实际地址。[快速开始](./quick-start.zh-CN.md)使用固定端口 3000。

```ts
import { mcp } from './hello.ts'

await mcp.listen(0)
console.error(mcp.url)
```

## mcp.stdio

`await mcp.stdio()` 将实例连接到标准输入和标准输出。让支持启动子进程的客户端运行这个入口文件。标准输出专供 MCP 消息使用，应用日志写到标准错误。

```ts
import { mcp } from './hello.ts'

await mcp.stdio()
```

## mcp.close

`await mcp.close()` 发出取消信号，关闭实例的传输连接，并清空 `mcp.url`。可以重复调用。共享实例应在应用退出时关闭。需要重新启动时，请创建新实例。

## 错误处理

| 出错位置 | 如何判断 |
| --- | --- |
| 注册工具 | 工具名无效、输入结构无法生成 JSON Schema，或声明权限却未配置认证时，`defineMcp` 会同步抛出异常。 |
| 本地调用 | Promise 会被拒绝。对于可预期的工具错误，捕获 `ToolError` 并读取 `error.code`。其他异常保留原始信息。 |
| HTTP | 先检查 HTTP 状态码。缺少凭据可能返回 401，权限不足可能返回 403。 |
| MCP 响应 | 查看 JSON-RPC 的 `error` 判断工具不存在等协议错误。即使 HTTP 返回 200，也要检查 `result.isError` 判断工具执行是否失败。 |

可预期的错误码有 `TOOL_BUSY`、`TOOL_TIMEOUT`、`RESULT_TOO_LARGE` 和 `TOOL_REJECTED`。MCP 客户端会在错误文本中收到错误码。其他执行异常只返回通用提示。成功返回对象时，响应同时提供文本和 `structuredContent`。数组放在 `structuredContent.items` 中。
