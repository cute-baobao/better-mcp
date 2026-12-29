import { z } from 'zod'
import { defineMcp } from '@redbao/better-mcp'
import { rollDice } from './tools.ts'

export const mcp = defineMcp({
  name: 'tabletop',
  context: async () => ({ round: 3 }),
  tools: {
    ping: () => 'pong' as const,

    add: {
      input: { a: z.number(), b: z.number() },
      execute: ({ a, b }) => a + b,
    },

    roll: rollDice,

    score: {
      description: '返回当前回合及玩家得分',
      input: z.object({ player: z.string(), points: z.number().default(0) }),
      execute: async ({ player, points }, ctx) => ({
        player, points, round: ctx.round,
      }),
    },
  },
})
