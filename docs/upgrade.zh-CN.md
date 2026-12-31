# 升级到 0.1.1

[English](./upgrade.md) · [API 清单](./api-0.1.json) · [变更日志](./changelog.zh-CN.md) · [插件开发](./plugins.zh-CN.md)

保留原有 Node 导入、框架路由和工具名。先替换包，验收通过后再按需启用执行限制、中间件或 Edge。[在 npm 上查看软件包](https://www.npmjs.com/package/@redbao/better-mcp)。

## 在隔离环境升级

复制现有项目，使用 Node 22.18+、ESM、严格 TypeScript 和 Zod 4。保留旧包和锁文件，安装开发依赖 `mcp-test-lab@^2.1.2`。回放前先检查测试用例的副作用。只导入可信入口，CLI 会执行模块顶层代码。

在 `mcp.ts` 所在目录执行以下命令，选择未占用的快照文件名。如果要用验收过的本地压缩包演练，把安装命令中的包名和版本换成 `./redbao-better-mcp-0.1.1.tgz`。

```sh
npx --no-install @redbao/better-mcp snapshot > before.json
npm install --ignore-scripts @redbao/better-mcp@0.1.1
npx --no-install @redbao/better-mcp --version
npx --no-install @redbao/better-mcp doctor
npx --no-install @redbao/better-mcp diff before.json
npx --no-install @redbao/better-mcp cases
```

核对 `result.version`，编译项目并运行原测试。预期 `added`、`removed`、`changed` 都是空数组。按身份分别比较工具清单。带认证的项目要用 `--url` 指向隔离的 HTTP 测试路由，通过环境提供凭据。直接调用写工具，检查匿名 401、只读 403 和零写入。授权后成功一次，撤权后再次拒绝。若需回滚，恢复上一个包版本和锁文件，执行 `npm ci` 后复跑同组用例。回滚代码不能撤销已发生的业务写入。

## 从 0.1.0 升级

已有的 `handle` 和 `extend` 默认收到的字段不变，`next()` 仍返回 `Promise<void>`。如果原来用中间件对象的 `access` 或 `mapResult` 字段保存自定义元数据，升级前请把它们移到别处。

各层可按需申请[校验后的入参和返回值副本](./plugins.zh-CN.md#读取入参和改写返回值)，相应数据需要能用 `structuredClone` 复制。需要改写成功值时再加 `mapResult`。添加后请复查本地返回类型、HTTP 和 stdio 结果以及输出限制。映射失败无法撤销此前已完成的写入。

## 与 0.0.4 的差异

| 范围 | 变化和处理方式 |
| --- | --- |
| 包导出 | 保留原有 14 个代码入口和 `package.json`。增加 `/middleware` 和 `/edge`。主入口增加 `defineMiddleware` 和 `ToolError` 类。新增类型包括 `Middleware`、`MiddlewareContext`、`Next`、`ToolErrorCode` 和 `ToolOutput`。 |
| 类型声明 | 通过 `contract.d.ts` 共享声明。保留原有参数次序，新增泛型参数有默认值。从包公开入口导入，内部 `dist/*` 文件可能移动。 |
| HTTP | 客户端取消或服务关闭时，等待中的普通 JSON 请求可以返回空 499。解析前检查状态码。SSE 关闭并丢弃迟到结果。超限请求仍返回 413，同时释放输入流。继续处理通知的空 202 和只有一条回复的批次数组。 |
| 工具定义 | `timeout`、`concurrency`、`output` 和 `middleware` 均为可选。库现在会读取这些字段。若原来用同名字段保存自定义元数据，请移到单独的应用对象。详见[执行限制](./guide.zh-CN.md#工具执行限制)。 |
| 错误 | 本地读取 `ToolError.code`。协议返回 `isError: true` 和文本错误码。`TOOL_TIMEOUT` 表示停止等待，`TOOL_BUSY` 表示名额已满，`TOOL_REJECTED` 表示中间件拒绝，`RESULT_TOO_LARGE` 表示结果超限。重试前核对实际写入状态。 |
| CLI | 保留原有 8 条命令和 `better-mcp` 可执行名称。增加 `doctor`、`validate`、`explain`、`export` 和 `generate cases`。字段见[使用指南](./guide.zh-CN.md)。生成的草稿需人工审阅。 |
| 0.0.9 到 0.1.0 | 公开 API 和运行时行为保持一致。0.1.0 升级演练会比对两个安装包中的全部 JavaScript 和声明文件。 |

如果原来用 `output` 保存展示偏好，可以将其移到工具定义之外。

```ts
import { defineMcp } from '@redbao/better-mcp'

const display = { save: { output: 'compact' } }
const mcp = defineMcp({
  name: 'notes',
  tools: {
    save: { execute: () => ({ saved: true, view: display.save.output }) },
  },
})
console.log(await mcp.call('save'))
await mcp.close()
```

## 0.1.x 兼容和弃用策略

补丁版本保留文档中的导入方式、可选配置默认值、调用签名、受支持传输和鉴权规则。CLI 标准输出保持单个 JSON 文档，包含 `command`、`ok`、`kind` 和命令对应的 `result` 或 `error`。退出码 0 表示成功，1 表示操作或检查失败，2 表示输入或环境错误。诊断保留 `code`、`severity`、`location`、`fix`。按错误码判断，允许新增字段，不依赖对象键顺序。提示文案、草稿生成值、内部文件和基准报告 JSON 可以演进。

弃用时先在变更日志和迁移指南中给出替代写法，旧用法保留至 0.1.x 结束。破坏性变化安排在 0.2.0 或之后。安全修复可能拒绝原先接受的不安全输入，必须说明具体影响。实验性运行时可以调整，变更会写入版本说明。

## 兼容性矩阵

| 目标 | 验证范围和限制 |
| --- | --- |
| Node 22.18.0、24.x、26.x | 支持本地调用、HTTP、stdio、CLI、Test Lab 2.1.2 和严格类型检查。受保护工具仅支持 HTTP。 |
| Hono 4/5、Express 5、Fastify 5、Koa 3、Node HTTP | 已通过实际框架的路由测试，参见[挂载示例](./guide.zh-CN.md#框架适配器)。 |
| Next.js 和 Nuxt | Next.js 验证 Fetch 处理器，Nuxt 验证 H3 1.15.11。完整框架部署和 H3 2.x 未验证。 |
| Better Auth 1.7.32 | Node 使用隔离会话和 OAuth。其他供应商的适配器使用本地测试数据。 |
| 本地 workerd 2026-12-29 | 支持 Fetch 接口，兼容日期 2026-12-01。普通客户端取消可能未传递，建议配置工具超时。 |
| Bun、Deno、Vercel Edge VM | 实验性，见[运行时矩阵](./edge.zh-CN.md)。未验证托管部署。 |

## 维护者复验

`npm run test:api` 比对构建结果和仓库 API 清单。[升级脚本](../scripts/check-upgrade.ts)从 0.0.4 标签读取原始示例，在三个临时项目中原地换包，并运行两种语言的快速开始和插件示例。完整命令见[发布指南](./releasing.zh-CN.md)。执行 `npm run docs:build` 构建双语站点并检查链接。
