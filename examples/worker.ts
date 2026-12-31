import { defineMcp } from '@redbao/better-mcp/edge'
import { z } from 'zod'

const mcp = defineMcp({
  name: 'edge-calculator',
  tools: {
    add: {
      input: { a: z.number(), b: z.number() },
      timeout: 2000,
      execute: ({ a, b }) => a + b,
    },
  },
})

export default { fetch: mcp.fetch }
