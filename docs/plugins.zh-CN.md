# 编写插件

[使用指南](./guide.zh-CN.md) · [English](./plugins.md) · [认证接入](../examples/auth/README.zh-CN.md)

按职责选择扩展点。框架适配器负责挂载路由，认证插件负责校验身份。通过权限和参数检查后，工具中间件才会执行。

## 在写入前拒绝请求

在已安装包的 ESM 项目中，将下面的代码保存为 `maintenance.ts`，执行 `node maintenance.ts`。第一次写入成功，进入维护状态后第二次调用被拒绝。输出中的版本号和实际写入次数都应为 1。

```ts
import { defineMcp, defineMiddleware, ToolError } from '@redbao/better-mcp'

function maintenance(blocked: () => boolean) {
  return defineMiddleware({
    extend: ({ invocationId }) => ({ requestId: invocationId }),
    async handle({ signal }, next) {
      signal.throwIfAborted()
      if (blocked()) return
      await next()
    },
  })
}

let offline = false
let writes = 0
const mcp = defineMcp({
  name: 'example',
  middleware: [maintenance(() => offline)],
  tools: {
    save: {
      execute: (_, ctx) => ({ requestId: ctx.requestId, revision: ++writes }),
    },
  },
})

try {
  const saved = await mcp.call('save')
  offline = true
  try {
    await mcp.call('save')
    throw new Error('Expected rejection')
  } catch (error) {
    if (!(error instanceof ToolError) || error.code !== 'TOOL_REJECTED') throw error
    console.log(JSON.stringify({ revision: saved.revision, writes, code: error.code }))
  }
} finally {
  await mcp.close()
}
```

为保证类型推导，把全局 `middleware` 放在 `tools` 前。只想拦截一个工具时，把它移到 `save.middleware`。直接返回会使调用以 `TOOL_REJECTED` 失败。放行时只执行一次 `await next()`，重复调用会抛错。用 `finally` 清理资源。写入后的异常不会撤销已产生的副作用。

## 上下文和生命周期

1. 身份、权限和输入检查在分配执行名额之前完成。工具超时和并发限制覆盖上下文构建、中间件和实际执行。
2. `extend` 每次返回一个普通对象。执行函数能推导新增字段，后续中间件从 `locals` 读取。新增字段应使用独立名称，重名会报错。`user`、`scopes`、`request` 和 `signal` 不能被覆盖。
3. 全局中间件先进入，工具中间件后进入，退出时顺序相反。将 `signal` 传给支持取消的下游操作。超时会结束调用方的等待，底层任务退出前仍占用名额。
4. 中间件退出后再检查输出。客户端超时或结果超限时，先核对写入结果，避免重试造成重复写入。

元数据快照只做浅冻结。共享闭包和 `locals` 中不要放密钥或可变用户数据。[内置插件](../examples/middleware.ts)提供追踪 ID、完成事件和按实例计数的固定窗口限流。审计会等待写入器完成并忽略其异常，应为写入器设置超时。需要可靠留痕时使用持久化存储，跨实例配额使用共享存储。

## 认证插件

优先复用 [Better Auth 会话或 MCP OAuth](../examples/auth/README.zh-CN.md)。已有验证器可以接入 `@redbao/better-mcp/auth` 中的 `defineAuth`、`apiKey` 或 `bearer`。凭据无效时返回 `null`，从已验证的服务端数据生成 `user` 和 `scopes`。在工具中检查资源归属。受保护定义只允许 HTTP，凭据不得出现在诊断、结果和快照中。

## 测试与分发

- 覆盖成功、拒绝、异常、取消和两种身份的并发调用，统计写入次数。直接调用受保护的 HTTP 工具，匿名应返回 401，权限不足应返回 403，两者都必须零写入。
- 在仓库执行 `npm run example:middleware` 和 `npm run test:auth`，参考[中间件测试](../test/middleware.test.ts)和[升级演练](./upgrade.zh-CN.md)。
- 通过 ESM 导出插件工厂，把 `@redbao/better-mcp` 放在兼容 0.1.x 的 peerDependencies 中。厂商 SDK 只在可选插件中导入。Edge 插件要单独做[运行时验证](./edge.zh-CN.md)。
