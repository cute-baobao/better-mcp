import { defineMcp, defineMiddleware, ToolError } from '@redbao/better-mcp'
import { audit, rateLimit, trace } from '@redbao/better-mcp/middleware'
import { z } from 'zod'

// Show only synthetic numbers. A real audit sink should never log raw arguments or results.
const summarize = defineMiddleware({
  access: ['input', 'result'],
  async handle(ctx, next) {
    console.error('input', ctx.input.a, ctx.input.b)
    await next()
    console.error('result', ctx.result)
  },
  mapResult(value, ctx) {
    if (typeof value !== 'number' || typeof ctx.locals.traceId !== 'string') throw new Error('Invalid total')
    return { traceId: ctx.locals.traceId, count: value }
  },
})

const mcp = defineMcp({
  name: 'audit-demo',
  middleware: [trace(), audit(event => { console.error(JSON.stringify(event)) })],
  tools: {
    add: {
      input: { a: z.number(), b: z.number().default(18) },
      middleware: [rateLimit({ limit: 1, windowMs: 60_000 }), summarize],
      execute: ({ a, b }) => a + b,
    },
  },
})

try {
  const first = await mcp.call('add', { a: 24 })
  try {
    await mcp.call('add', { a: 24 })
    throw new Error('Expected rate limit')
  } catch (error) {
    if (!(error instanceof ToolError) || error.code !== 'TOOL_REJECTED') throw error
    console.log(JSON.stringify({ first, second: error.code }))
  }
} finally {
  await mcp.close()
}
