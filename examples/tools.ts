import { z } from 'zod'
import { defineTool } from '@redbao/better-mcp'

// 内部函数名不影响对外暴露的工具名。
export const rollDice = defineTool({
  description: '掷一次骰子，默认六面',
  input: { sides: z.number().int().min(2).max(100).default(6) },
  execute: ({ sides }) => 1 + Math.floor(Math.random() * sides),
})
