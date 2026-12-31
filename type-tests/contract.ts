import { z } from 'zod'
import { defineMcp, defineTool } from '@redbao/better-mcp'
import { mcp } from '../examples/mcp.ts'

const ping = mcp.call('ping')
const annotated = defineTool({ annotations: { readOnlyHint: true }, execute: () => 1 })
defineMcp({ name: 'json', http: { responseMode: 'json' }, tools: {
  annotated, inline: { annotations: { title: 'Read', openWorldHint: false }, execute: () => 1 },
} })
// @ts-expect-error annotation hints are booleans
defineTool({ annotations: { readOnlyHint: 'yes' }, execute: () => 1 })
// @ts-expect-error invalid inline tool hint
defineMcp({ name: 'invalid', tools: { t: { annotations: { destructiveHint: 1 }, execute: () => 1 } } })
const limited = defineTool({
  timeout: 100, concurrency: 3, output: { maxBytes: 1024, text: value => String(value) },
  input: { x: z.number() }, execute: ({ x }) => ({ x }),
})
const limitedServer = defineMcp({ name: 'limits', tools: {
  limited, fast: { timeout: 10, concurrency: 1, output: { maxBytes: 64 }, execute: () => 42 as const },
} })
const limitedValue: Promise<{ x: number }> = limitedServer.call('limited', { x: 1 })
const literal: Promise<42> = limitedServer.call('fast')
// @ts-expect-error timeout is a number of milliseconds
defineTool({ timeout: '1s', execute: () => 1 })
// @ts-expect-error a result size limit counts bytes
defineTool({ output: { maxBytes: '10' }, execute: () => 1 })
// @ts-expect-error a summary must return text
defineTool({ output: { maxBytes: 10, text: () => 5 }, execute: () => 1 })
const sum = mcp.call('add', { a: 2, b: 3 })
const d6 = mcp.call('roll')
const d20 = mcp.call('roll', { sides: 20 })
const score = mcp.call('score', { player: 'Ada' })

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2)
    ? true : false
type Check<T extends true> = T

type Calls = [
  Check<Equal<typeof ping, Promise<'pong'>>>,
  Check<Equal<typeof sum, Promise<number>>>,
  Check<Equal<typeof d6, Promise<number>>>,
  Check<Equal<typeof d20, Promise<number>>>,
  Check<Equal<typeof score, Promise<{ player: string; points: number; round: number }>>>,
]

// @ts-expect-error 未注册工具
mcp.call('rol')
// @ts-expect-error 不能用项目内部的变量名调用
mcp.call('rollDice')
// @ts-expect-error 缺少 b
mcp.call('add', { a: 1 })
// @ts-expect-error 不接受字符串
mcp.call('add', { a: 1, b: '2' })
// @ts-expect-error 无参工具不能多传参数
mcp.call('ping', {})
// @ts-expect-error 默认值不改变字段原有类型
mcp.call('roll', { sides: '20' })
// @ts-expect-error 必填字段 player 不可省略
mcp.call('score')
// @ts-expect-error 需要参数时必须提供 schema
defineMcp({ name: 'invalid', tools: { echo: (v: string) => v } })
// @ts-expect-error 没有注入 db
defineMcp({ name: 'invalid', tools: { read: { execute: (_, ctx) => ctx.db } } })
// @ts-expect-error 这里应使用 z.string()
defineMcp({ name: 'invalid', tools: { t: { input: { q: 'text' }, execute: () => 3 } } })

const transform = defineMcp({
  name: 'transform',
  tools: {
    length: {
      input: { text: z.string().transform(value => value.length), tag: z.string().default('v') },
      execute: ({ text, tag }, ctx) => {
        type Parsed = [
          Check<Equal<typeof text, number>>,
          Check<Equal<typeof tag, string>>,
          Check<Equal<typeof ctx.signal, AbortSignal>>,
        ]
        return tag + text.toFixed(0)
      },
    },
  },
})
transform.call('length', { text: 'abc' })
// @ts-expect-error 调用方传入变换前的原始值
transform.call('length', { text: 3 })
