# 变更日志

[English](../CHANGELOG.md) · [升级指南](./upgrade.zh-CN.md) · [版本路线图](./roadmap.zh-CN.md)

## 0.1.1

- 中间件可以在执行前读取校验后的入参，在 `await next()` 成功后读取返回值副本。通过 [`access`](./plugins.zh-CN.md#ctx-能拿到什么) 逐层声明所需字段，也能按需读取已验证用户和 HTTP 请求头。
- 用 [`mapResult(value, ctx)`](./plugins.zh-CN.md#读取入参和改写返回值) 在输出限制和序列化之前改写成功值。本地 TypeScript 调用会推导新的返回类型，旧中间件保留 `next(): Promise<void>`。
- 中英文插件教程提供五个可运行示例，包括加法工具和带认证的 HTTP 调用。打包测试会安装实际压缩包，编译并运行这些示例。

## 0.1.0

[npm 上的 0.1.0](https://www.npmjs.com/package/@redbao/better-mcp/v/0.1.0) · [发布验收](https://github.com/cute-baobao/better-mcp/actions/runs/52971286356) · [性能对比](./comparison.zh-CN.md)

- 明确 [0.1.x 兼容策略和升级步骤](./upgrade.zh-CN.md)。保留 0.0.4 的所有公开入口。如果应用用新增选项的同名字段存放自定义元数据，请将这些值移到工具定义之外。运行时代码和类型声明文件与 0.0.9 一致。
- 在 CI 中跟踪[公共 API](./api-0.1.json)。使用打好的压缩包，分别演练从 0.0.4 升级本地、Hono + Better Auth 和 stdio 项目。推送版本标签时上传升级报告和 HTTP 基准趋势数据。
- 构建中英文文档站并检查链接，提供[插件示例](./plugins.zh-CN.md)、[成对性能测量](./bench.zh-CN.md)和运行时支持级别。可从 CI 下载文档站。

## 0.0.9

- 新增仅提供 Fetch 接口的 `@redbao/better-mcp/edge` 子路径。主入口保留 Node 功能，两个入口共用同一个 HTTP 服务。
- 在关闭 Node 兼容模式的 workerd 中验证安装包。分别测试 Bun、Deno 和 Vercel Edge VM，三者均列为实验性目标。详见[运行时支持和取消限制](./edge.zh-CN.md)。

## 0.0.8

- CLI 新增 `doctor`、`validate`、`explain`、`export` 和 `generate cases`，保留已有命令和退出码。本地校验会在子进程中导入可信代码，返回结构化诊断结果。
- 以当前身份发现可见工具并生成测试草稿，生成时不执行业务逻辑。写入草稿时只允许新建文件。使用 Test Lab 回放前，请审阅占位符、操作的副作用和断言。详见 [Agent 指南](./guide.zh-CN.md#诊断与生成测试草稿)。

## 0.0.7

- 通过全局和单工具中间件包装已通过校验的调用。已验证的身份、取消信号和请求与类型推导出的扩展字段分开保存。提前终止时返回 `TOOL_REJECTED`。重复调用 `next()` 不会再次执行业务逻辑。
- 在 `@redbao/better-mcp/middleware` 中提供可选的追踪、尽力投递的审计事件和进程内固定时间窗口限流。无需新增依赖或迁移。参见[中间件示例](../examples/middleware.ts)。

## 0.0.6

- 新增可选的工具超时（毫秒）、单实例并发上限和按 UTF-8 字节数计算的结果大小限制，可配置文本摘要。已有工具的默认行为保持不变。
- 本地调用使用稳定的 `ToolError` 错误码，HTTP 和 stdio 返回文本错误。超时任务在实际退出前仍占用并发名额。参见[工具执行限制](./guide.zh-CN.md#工具执行限制)。

## 0.0.5

- 客户端中断或服务关闭时，普通 JSON 调用以空的 499 响应结束。SSE 流关闭，迟到的工具结果会被丢弃。将工具收到的取消信号传给下游，才能取消底层工作。
- 上传内容超出 4 MiB 时返回 413 并释放输入流。Node 会保留套接字，以便发回响应。
- 与 SDK 对照协议行为，覆盖权限范围不足和实际执行次数。批次只有一条回复时仍返回数组，避免暴露校验失败时的原始输入。
- 新增 `npm run bench`，涵盖六项进程内测量和三个独立 HTTP 场景，还可选择对比基线和执行 128 MiB 容器检查。参见[基准测试指南](./guide.zh-CN.md#http-内存基准)。

## 0.0.4

- 复用已编译的工具，支持预解析的 JSON，延迟加载服务端 SDK，并检查应用打包结果。
