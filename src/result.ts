import type { CallToolResult } from '@modelcontextprotocol/server'

function serialize(value: unknown) {
  const text = JSON.stringify(value)
  if (text === undefined) throw new TypeError('Tool returned a non-JSON value')
  return text
}

export function encodeResult(value: unknown): CallToolResult {
  if (value === undefined) return { content: [] }
  if (typeof value === 'string') return { content: [{ type: 'text', text: value }] }
  const text = serialize(value)
  const result: CallToolResult = { content: [{ type: 'text', text }] }
  if (typeof value === 'object' && text[0] === '[') result.structuredContent = { items: JSON.parse(text) }
  else if (typeof value === 'object' && text[0] === '{') result.structuredContent = JSON.parse(text)
  return result
}

// On the single-reply path the wire is the final destination. Reuse the JSON
// produced by stringify instead of parsing and walking the whole result again.
// Only complete JSON tokens from stringify may enter the envelope unescaped.
export function serializeReply(id: string | number, value: unknown, extra?: object) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify({ result: { ...encodeResult(value), ...extra }, jsonrpc: '2.0', id })
  }
  const text = serialize(value)
  let structured = text[0] === '[' ? `{"items":${text}}` : text[0] === '{' ? text : undefined
  if (!extra && text[0] === '{' && text.includes('"__proto__":')) {
    // As in the SDK's legacy record schema, omit this key at the root only.
    const record = JSON.parse(text)
    delete record.__proto__
    structured = JSON.stringify(record)
  }
  const content = JSON.stringify([{ type: 'text', text }])
  const data = structured ? `,"structuredContent":${structured}` : ''
  const fields = extra ? ',' + JSON.stringify(extra).slice(1, -1) : ''
  return `{"result":{"content":${content}${data}${fields}},"jsonrpc":"2.0","id":${JSON.stringify(id)}}`
}
