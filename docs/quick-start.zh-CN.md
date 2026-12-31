# 快速开始

[English](./quick-start.md) · [使用指南](./guide.zh-CN.md)

用几行 TypeScript 定义一个 MCP 服务。通过 HTTP 调用它的 `ping` 工具，就能收到 `pong`。

## 安装

准备好 Node.js 22.18 或更高版本，在空目录中运行以下命令。Node 可以直接执行这个 TypeScript 文件。

```sh
npm init -y
npm pkg set type=module
npm install @redbao/better-mcp
```

## 创建服务

新建 `server.ts`。`tools` 中的每个键都会成为客户端可以发现和调用的工具名。

```ts
import { defineMcp } from '@redbao/better-mcp'

const mcp = defineMcp({
  name: 'hello',
  tools: { ping: () => 'pong' },
})

await mcp.listen(3000)
console.log(mcp.url)
```

启动服务，保持这个终端运行。

```sh
node server.ts
```

终端会打印 `http://127.0.0.1:3000/mcp`。服务只监听本机地址。

## 调用工具

另开一个终端，用 curl 发送 `tools/call` 请求。

```sh
curl -fsS http://127.0.0.1:3000/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"ping","arguments":{}}}'
```

服务端通过 SSE 返回一条消息。查看 `result.content[0].text`，值应为 `pong`。

```text
event: message
data: {"result":{"content":[{"type":"text","text":"pong"}]},"jsonrpc":"2.0","id":1}
```

在第一个终端按 `Ctrl+C` 停止服务。

## 在本地调用同一个工具

在测试中可以直接调用工具，无需监听端口。将 `server.ts` 的最后两行替换为以下代码，再运行 `node server.ts`，终端会打印 `pong` 并退出。

```ts
console.log(await mcp.call('ping'))
await mcp.close()
```

需要接收带类型的参数时，运行 `npm install zod@4`，再[用 Zod 定义工具](./guide.zh-CN.md#定义工具)。接入桌面客户端时，参见 [stdio 配置](./guide.zh-CN.md#配置-stdio-客户端)。

## 可选的示例项目

如果想试试带回归测试的独立示例，在同一目录运行以下命令。CLI 会创建 `mcp.ts` 和 `mcp-cases.json`，向 `AGENTS.md` 写入使用说明，再通过 stdio 运行 4 个用例。原来的 `server.ts` 会保留。

示例会直接导入 Zod。如果之前选择了其他包管理器，请继续用它安装这些依赖。

```sh
npm install zod@4
npm install -D mcp-test-lab@2.1.2
npx --no-install @redbao/better-mcp init
npx --no-install @redbao/better-mcp cases
```
