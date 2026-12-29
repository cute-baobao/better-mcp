import { defineMcp } from '@redbao/better-mcp'
import { number } from 'zod'

export const mcp = defineMcp({
  name: 'calculator',
  tools: {
    ping: () => 'pong',
    add: {
      description: 'Add two numbers',
      input: { a: number(), b: number() },
      execute: ({ a, b }) => a + b,
    },
  },
})
