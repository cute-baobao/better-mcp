import type { CallToolResult } from '@modelcontextprotocol/server'

export function encodeResult(value: unknown): CallToolResult {
  if (value === undefined) return { content: [] }
  if (typeof value === 'string') return { content: [{ type: 'text', text: value }] }

  // Serialize once, even for values with a custom toJSON method. Both views
  // must describe the same JSON data and be safe for the SDK to serialize.
  const text = JSON.stringify(value)
  if (text === undefined) throw new TypeError('Tool returned a non-JSON value')
  const result: CallToolResult = { content: [{ type: 'text', text }] }
  if (value !== null && typeof value === 'object') {
    const data: unknown = JSON.parse(text)
    if (Array.isArray(data)) result.structuredContent = { items: data }
    else if (data !== null && typeof data === 'object') result.structuredContent = data as Record<string, unknown>
  }
  return result
}
