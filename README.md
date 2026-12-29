# better-mcp

[简体中文](./README.zh-CN.md) · 0.0.1 · [MIT](./LICENSE)

Define MCP tools as a TypeScript object. Call them directly in a test, mount them on an HTTP route, or run them over stdio.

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

const total = await mcp.call('add', { a: 2, b: 3 }) // 5, inferred as number
```

The keys are the public tool names. TypeScript checks the name, arguments and return type of each call.

## Try it

Use Node.js 22.18+ and an ESM project. Enable TypeScript strict mode for inference.

```sh
git clone https://github.com/cute-baobao/better-mcp.git
cd better-mcp
npm ci
node examples/local.ts
```

The [tabletop example](./examples/mcp.ts) runs `ping`, `add`, `roll` and `score` without opening a port. To serve the same tools over HTTP, run `node examples/http.ts` and connect an MCP client to `http://127.0.0.1:3000/mcp`.

### Install in another project

**The npm registry entry for `better-mcp@0.0.1` belongs to a different package.** Build this version from the checkout.

```sh
# In better-mcp
npm pack

# In your application, use the path to the file created above
npm install /path/to/better-mcp-0.0.1.tgz zod@4
```

## Define a tool

Use a function for a tool with no arguments. Use an object when you need a description, input or context. To move a tool to its own module, wrap its definition in `defineTool`.

```ts
// tools.ts
import { defineTool } from 'better-mcp'
import { z } from 'zod'

export const measure = defineTool({
  description: 'Count the characters in a label',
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
  return { percentile, ms: 128 } // Sample data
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

- Callers pass raw inputs. `execute` gets the parsed values after defaults, refinements and transforms, including asynchronous ones. Omit the argument if all fields are optional or defaulted.
- A field map rejects unknown keys. A supplied Zod object keeps its own unknown-key policy. Tool discovery uses the input side of the JSON Schema. Registration fails early if Zod cannot describe it.
- The context factory runs once per validated call. Put `context` before `tools` so TypeScript can infer its fields in inline tools. If you put it last, annotate its parameter with the exported `BaseContext` type.
- Standalone tools infer the base `ctx.signal` and optional `ctx.request`. The request is available for HTTP headers and URL access. The transport owns its body.
- Use tool names of 1–128 ASCII letters, digits, dots, hyphens or underscores. Object prototype keys such as `constructor` are reserved.

## Run the server

| Entry point | Behavior |
| --- | --- |
| `await mcp.call(name, input?)` | Validates locally and returns the original value. Errors reject the promise. |
| `mcp.fetch(request)` | Accepts a web `Request` and returns a `Promise<Response>`. Safe to pass as a detached function. |
| `await mcp.listen(3000)` | Serves `/mcp` on `127.0.0.1`. Use port `0` and read `mcp.url` for an available port. |
| `await mcp.stdio()` | Reads stdin and writes MCP messages to stdout. Send application logs to stderr. |
| `await mcp.close()` | Stops the instance and signals cancellation. Create a new instance to restart. |

### HTTP route

For a Next.js App Router route, export the handler directly.

```ts
// app/api/mcp/route.ts
import { mcp } from '@/lib/mcp'

export const POST = mcp.fetch
```

HTTP uses stateless Streamable HTTP. The handler accepts POST and returns 405 for other methods. Requests with an `Origin` must match the request URL's origin. The local listener also checks the Host header. **Authentication is up to your app.** Check access before passing requests to `mcp.fetch` when exposing private tools. The context factory does not run during discovery.

### Stdio client

Point your client at [the stdio entry](./examples/stdio.ts) after running `npm ci` in the checkout.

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

## Results and errors

| JavaScript result | MCP result |
| --- | --- |
| String, number, boolean, `null` | Text |
| JSON object | `structuredContent` and JSON text |
| Array | `structuredContent: { items: [...] }` and JSON text of the array |
| `undefined` | Empty content |
| Promise | The resolved value follows the same rules |

Use JSON-compatible data over MCP. Invalid inputs yield a tool error with field information. Execution and serialization failures return a generic tool error to keep internal details private. Unknown tools produce protocol errors. Use `mcp.call` to inspect the original exception locally.

## Development

`npm test` builds the package, checks the [type contract](./type-tests/contract.ts), and runs local, Fetch, loopback HTTP and subprocess stdio tests. The transport tests use the official MCP client with protocol revisions `2025-11-25` and `2026-07-28`.
