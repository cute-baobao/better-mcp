import { defineMcp, defineMiddleware } from '@redbao/better-mcp'

export const sample = { list: ['汉字', '🔥'] }
export const summary = '结果'
const exact = Buffer.byteLength(JSON.stringify({
  content: [{ type: 'text', text: summary }], structuredContent: sample,
}))

export function limited() {
  const gate = Promise.withResolvers<void>()
  let active = 0
  let peak = 0
  let starts = 0
  let aborts = 0
  return defineMcp({
    name: 'limited', http: { responseMode: 'json' },
    tools: {
      block: {
        concurrency: 3,
        execute: async () => {
          starts++
          peak = Math.max(peak, ++active)
          try { await gate.promise; return 'done' }
          finally { active-- }
        },
      },
      slow: {
        timeout: 40, concurrency: 1,
        execute: async (_, { signal }) => {
          signal.addEventListener('abort', () => { aborts++ }, { once: true })
          await gate.promise
          return 'ok'
        },
      },
      release: () => { gate.resolve(); return 'released' },
      stats: () => ({ active, peak, starts, aborts }),
      mapped: {
        middleware: [defineMiddleware({
          access: ['input', 'request', 'user'],
          mapResult(value, ctx) {
            if (ctx.user || Object.keys(ctx.input).length) throw Error('unexpected metadata')
            return { value, via: ctx.request ? 'http' : 'direct' }
          },
        })],
        execute: () => 42,
      },
      expanded: {
        middleware: [defineMiddleware({ mapResult: () => sample })],
        output: { maxBytes: exact - 1, text: summary },
        execute: () => 'ok',
      },
      fits: { output: { maxBytes: exact, text: summary }, execute: () => sample },
      big: { output: { maxBytes: exact - 1, text: summary }, execute: () => sample },
    },
  })
}
