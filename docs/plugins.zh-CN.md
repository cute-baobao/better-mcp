# 编写工具中间件

[使用指南](./guide.zh-CN.md) · [English](./plugins.md) · [认证接入](../examples/auth/README.zh-CN.md)

想给每个工具打日志，或在维护期间暂停写入？把这段逻辑写成一个中间件，注册到 `middleware` 数组里。先学会 `handle(ctx, next)` 就够了。需要给工具添加字段时，再用 `extend(ctx)`。

## 给 ping 加两行日志

用 Node.js 22.18 或更高版本，按照[快速开始](./quick-start.zh-CN.md#安装)安装 `@redbao/better-mcp`。把下面的代码保存为 `log.ts`，运行 `node log.ts`。这个例子在本地调用工具，无需启动 HTTP 服务。

```ts
// log.ts
import { defineMcp, defineMiddleware } from '@redbao/better-mcp'

const log = defineMiddleware({
  async handle(ctx, next) {
    console.error('before', ctx.tool)
    await next()
    console.error('after', ctx.tool)
  },
})

const mcp = defineMcp({
  name: 'hello',
  middleware: [log],
  tools: { ping: () => 'pong' },
})

console.log(await mcp.call('ping'))
await mcp.close()
```

`defineMiddleware` 帮你保留 TypeScript 类型。让 `log` 生效的是 `middleware: [log]` 这一行。如果删掉它，调用 `ping` 就只会打印 `pong`。保留它时，终端会打印三行。

```text
before ping
after ping
pong
```

1. 进入 `handle` 时，`ctx.tool` 是这次调用的工具名 `'ping'`。
2. `await next()` 放行并等待下一层。这里只有一层，所以轮到 `ping` 执行，产生 `'pong'`。
3. 工具成功完成，控制权回到 `handle`，打印 `after ping`。等中间件退出，最外面的 `mcp.call` 才拿到 `'pong'`。

**`next()` 返回 `Promise<void>`。** 写 `const result = await next()` 只会得到 `undefined`。出错时会跳过 `await next()` 后面的普通语句，需要始终执行的清理逻辑放进 `finally`。示例用 `console.error` 写日志，切到 stdio 时要把标准输出留给 MCP 消息。

## ctx 能拿到什么

`handle` 和 `extend` 都接收 `MiddlewareContext`。以刚才的本地调用为例，框架提供六个字段。

| 字段 | 类型 | 在这次调用里能读到什么 |
| --- | --- | --- |
| `ctx.tool` | `string` | 工具名 `'ping'` |
| `ctx.invocationId` | `string` | 每次调用新生成的 UUID，各层共用。它与 JSON-RPC 请求 ID 独立 |
| `ctx.signal` | `AbortSignal` | 开始时 `aborted` 为 `false`。把它传给支持取消的操作，如 `fetch(url, { signal: ctx.signal })` |
| `ctx.authenticated` | `boolean` | `false`。通过框架 `auth` 验证的 HTTP 调用为 `true` |
| `ctx.scopes` | `readonly string[]` | `[]`。认证后是调用方获授的权限，例如 `['notes:read']` |
| `ctx.locals` | `Readonly<Record<string, unknown>>` | `{}`。应用的 `context` 和已运行的 `extend` 可以为本次调用添加字段 |

**参数和结果在哪里？** 当前中间件没有 `ctx.input`、`ctx.result`、`ctx.request` 或 `ctx.user`。需要按参数做判断时，在工具的 `execute(input, ctx)` 中读取已校验的 `input`。需要处理返回值时，在 `execute` 返回前处理，或在本地调用方等待 `mcp.call`。

## 把数据传给工具

假设 `greet` 要根据语言偏好问好。应用用 `context` 选出语言，中间件用 `extend` 生成问候语，工具只管把问候语和名字拼起来。

运行 `npm install zod@4`，把下面的独立示例保存为 `greet.ts`，然后执行 `node greet.ts`。

```ts
// greet.ts
import { defineMcp, defineMiddleware } from '@redbao/better-mcp'
import { z } from 'zod'

const translate = defineMiddleware({
  extend(ctx) {
    return { greeting: ctx.locals.locale === 'zh' ? '你好' : 'Hello' }
  },
  async handle(ctx, next) {
    console.error(ctx.tool, ctx.locals.locale, ctx.locals.greeting)
    await next()
  },
})

const mcp = defineMcp({
  name: 'hello',
  context: ({ request }) => ({
    locale: request?.headers.get('x-locale') === 'zh' ? 'zh' : 'en',
  }),
  middleware: [translate],
  tools: {
    greet: {
      input: { name: z.string() },
      execute: ({ name }, ctx) => `${ctx.greeting} ${name}`,
    },
  },
})

console.log(await mcp.call('greet', { name: 'Ada' }))
await mcp.close()
```

本地调用没有请求头，终端先打印 `greet en Hello`，再打印 `Hello Ada`。同一个工具通过 HTTP 接收 `x-locale: zh` 时，会返回 `你好 Ada`。

| 执行位置 | 这里怎样读数据 | 本地调用 | HTTP 带 `x-locale: zh` |
| --- | --- | --- | --- |
| `context` | `request?.headers.get('x-locale')` | `undefined` | `'zh'` |
| `extend` | `ctx.locals.locale` | `'en'` | `'zh'` |
| `handle` | `ctx.locals.greeting` | `'Hello'` | `'你好'` |
| `execute` | `ctx.greeting` | `'Hello'` | `'你好'` |
| 调用方 | 工具结果 | `Hello Ada` | `你好 Ada` |

<details>
<summary>用 curl 验证 HTTP 请求头</summary>

把 `greet.ts` 的最后两行替换为 `await mcp.listen(3000)`，运行 `node greet.ts`。在另一个终端发送请求。

```sh
curl -fsS http://127.0.0.1:3000/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -H 'x-locale: zh' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"greet","arguments":{"name":"Ada"}}}'
```

服务端会打印 `greet zh 你好`。SSE 响应里的 `result.content[0].text` 为 `你好 Ada`。按 `Ctrl+C` 停止服务。

</details>

**同一个字段有两种读法。** 中间件用 `ctx.locals.greeting`，工具用 `ctx.greeting`。工具的 `ctx` 和中间件的 `ctx` 类型不同。工具想拿调用 ID，可以用内置的 `trace()` 注入 `ctx.traceId`。

- `context` 每次调用运行一次。本地和 stdio 没有 `request`。HTTP 请求头来自客户端，语言偏好可以用它，身份和权限要从已验证的数据中获取。
- 同一层先运行 `extend`，再运行 `handle`。只有 `extend` 时，框架自动继续。它可以异步返回普通对象。`locals` 是浅冻结的快照，内层后来新增的字段不会出现在外层先前拿到的快照里。
- 在中间件里，`locals` 的字段值类型是 `unknown`，使用前先判断类型或比较值。在 `defineMcp` 里把 `context` 和全局 `middleware` 写在 `tools` 前，内联 `execute` 就能推导新增字段。
- 新增字段与已有业务字段重名会报错。框架忽略 `extend` 对 `signal`、`request`、`user` 和 `scopes` 的覆盖。不要把令牌、Cookie、原始请求或完整用户对象放进 `locals` 或日志。

## 在写入前拒绝请求

把 `middleware` 放在 `defineMcp` 顶层，对所有工具生效。下面只把 `guard` 放到 `save.middleware`，维护期间仍能调用 `ping`。

在 `handle` 里，**放行就调用一次 `await next()`，拒绝就在调用 `next` 之前直接 `return`**。这个例子用计数器代替数据库，保存为 `maintenance.ts`，运行 `node maintenance.ts`。

```ts
// maintenance.ts
import { defineMcp, defineMiddleware, ToolError } from '@redbao/better-mcp'

let readOnly = false
let writes = 0
const guard = defineMiddleware({
  async handle(_, next) {
    if (readOnly) return
    await next()
  },
})

const mcp = defineMcp({
  name: 'notes',
  tools: {
    save: {
      middleware: [guard],
      execute: () => ({ revision: ++writes }),
    },
    ping: () => 'pong',
  },
})

const saved = await mcp.call('save')
readOnly = true
try {
  await mcp.call('save')
} catch (error) {
  if (!(error instanceof ToolError) || error.code !== 'TOOL_REJECTED') throw error
  console.log(JSON.stringify({ revision: saved.revision, writes, code: error.code }))
} finally {
  await mcp.close()
}
```

```json
{"revision":1,"writes":1,"code":"TOOL_REJECTED"}
```

第一次调用写入一次。第二次 `guard` 直接返回，框架以 `TOOL_REJECTED` 拒绝调用，`execute` 没有再次运行。`_` 代表本例用不到的 `ctx`。不要重复调用 `next()` 或留到 `handle` 结束后调用，这两种情况都会抛错。

## 上下文和生命周期

一次调用经过身份、权限、参数和并发检查后，才会创建上下文。假设全局注册了 `log`，工具 `save` 注册了 `guard`，放行时的顺序如下。

```text
context → log 进入 → guard 进入 → save.execute → guard 退出 → log 退出
```

- `tools/list`、无效参数、认证失败、权限不足和 `TOOL_BUSY` 都不会进入工具中间件。要记录这些 HTTP 请求，请使用宿主框架的路由中间件。
- [工具超时](./guide.zh-CN.md#工具执行限制)覆盖 `context`、中间件和工具执行。即使调用方已超时，底层任务也要等到实际结束才会释放执行名额。
- 中间件退出后才检查输出。写入后的异常、超时或 `RESULT_TOO_LARGE` 都不会自动撤销写入。重试前先核对写入结果。

## 直接使用内置插件

从 `@redbao/better-mcp/middleware` 导入所需的函数。和自定义中间件一样，把返回的对象放进 `middleware` 数组。

| 用法 | 效果 |
| --- | --- |
| `trace()` | 把本次调用的 `invocationId` 提供给工具的 `ctx.traceId` |
| `audit(event => console.error(event))` | 记录工具名、调用 ID、认证状态、耗时和执行结果状态。放在 `guard` 前面才能记录它拒绝的调用 |
| `rateLimit({ limit: 10, windowMs: 60000 })` | 同一个插件实例每个固定窗口最多放行 10 次。所有使用该实例的工具和调用方共享额度 |

在仓库运行 `npm run example:middleware` 查看[完整示例](../examples/middleware.ts)。`audit` 会等待写入器完成并忽略写入器异常，建议限制写入耗时。需要可靠留痕时请用持久化存储，跨进程限流需要共享存储。

## 认证插件

要验证调用者身份，优先复用 [Better Auth 会话或 MCP OAuth](../examples/auth/README.zh-CN.md)。已有验证器可以接入 `@redbao/better-mcp/auth` 中的 `defineAuth`、`apiKey` 或 `bearer`。凭据无效时返回 `null`。

如果认证插件已经验证了 `user.teamId`，配置 `context: ({ user }) => ({ teamId: user.teamId })`。中间件就能读 `ctx.locals.teamId`，工具能读 `ctx.teamId` 和 `ctx.user`。用工具的 `scopes` 声明所需权限，并在 `execute` 里检查具体记录的归属。配置 `auth` 后只支持 HTTP。

## 测试与分发

要复用开头的日志插件，把 `defineMiddleware` 的导入和 `export const log = defineMiddleware(...)` 单独放进 `plugins/log.ts`。服务文件用 `import { log } from './plugins/log.ts'` 导入，继续写 `middleware: [log]`。把创建服务和测试调用的代码留在服务文件，导入插件时就不会执行 `ping`。

- 在仓库运行 `npm run test:auth`，参考[中间件测试](../test/middleware.test.ts)和[升级演练](./upgrade.zh-CN.md)。覆盖放行、拒绝、异常、取消和不同身份的并发调用。
- 直接调用受保护的 HTTP 工具，检查匿名请求返回 401、权限不足返回 403，且两种情况均没有写入。
- 要让其他项目复用插件，可以导出一个返回 `defineMiddleware(...)` 的 ESM 工厂函数，把 `@redbao/better-mcp` 放在兼容 0.1.x 的 peerDependencies 中。厂商 SDK 只在可选插件中导入。Edge 插件要单独做[运行时验证](./edge.zh-CN.md)。
