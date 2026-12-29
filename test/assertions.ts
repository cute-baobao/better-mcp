import assert from 'node:assert/strict'
import type { CallToolResult } from '@modelcontextprotocol/server'

export function textOf(result: CallToolResult) {
  const first = result.content[0]
  assert.ok(first && first.type === 'text')
  return first.text
}
