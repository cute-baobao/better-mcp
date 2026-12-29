import { defineMcp } from '@redbao/better-mcp'
import { z } from 'zod'

export const mcp = defineMcp({
  name: 'calculator',
  tools: {
    ping: () => 'pong',
    add: {
      description: 'Add two numbers',
      input: { a: z.number(), b: z.number() },
      execute: ({ a, b }) => a + b,
    },
  },
})
