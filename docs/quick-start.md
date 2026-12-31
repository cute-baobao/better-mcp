# Quick start

[简体中文](./quick-start.zh-CN.md) · [Guide](./guide.md)

Define an MCP server in a few lines of TypeScript. You’ll call its `ping` tool over HTTP and get `pong` back.

## Install

Start in an empty directory with Node.js 22.18 or later. Node can run this TypeScript file directly.

```sh
npm init -y
npm pkg set type=module
npm install @redbao/better-mcp
```

## Create the server

Create `server.ts`. Each key in `tools` becomes a tool name that clients can discover and call.

```ts
import { defineMcp } from '@redbao/better-mcp'

const mcp = defineMcp({
  name: 'hello',
  tools: { ping: () => 'pong' },
})

await mcp.listen(3000)
console.log(mcp.url)
```

Start the server and leave this terminal open.

```sh
node server.ts
```

The server prints `http://127.0.0.1:3000/mcp`. It listens only on your machine.

## Call the tool

In a second terminal, send a `tools/call` request with curl.

```sh
curl -fsS http://127.0.0.1:3000/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"ping","arguments":{}}}'
```

The response contains a single server-sent event (SSE). Look for `pong` in `result.content[0].text`.

```text
event: message
data: {"result":{"content":[{"type":"text","text":"pong"}]},"jsonrpc":"2.0","id":1}
```

Press `Ctrl+C` in the first terminal to stop the server.

## Call the same tool locally

For a test that runs without a port, replace the last two lines of `server.ts` with the following and run `node server.ts` again. It prints `pong` and exits.

```ts
console.log(await mcp.call('ping'))
await mcp.close()
```

To accept typed arguments, run `npm install zod@4` and [define a tool with a Zod schema](./guide.md#define-a-tool). To connect a desktop client, see [stdio setup](./guide.md#stdio-client).

## Optional starter project

For a separate example with regression tests, run these commands in the same directory. The CLI creates `mcp.ts` and `mcp-cases.json`, adds guidance to `AGENTS.md` and runs four cases over stdio. Your `server.ts` stays unchanged.

The starter imports Zod directly. If you chose another package manager, use it for these dependencies too.

```sh
npm install zod@4
npm install -D mcp-test-lab@2.1.2
npx --no-install @redbao/better-mcp init
npx --no-install @redbao/better-mcp cases
```
