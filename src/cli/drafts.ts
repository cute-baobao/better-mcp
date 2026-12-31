import { writeFile } from 'node:fs/promises'
import type { Tool } from './catalog.js'
import { CliError } from './lab.js'

type Schema = Record<string, unknown>
type Draft = {
  name: string
  method: 'tools/call'
  params: { name: string; arguments: Record<string, unknown> }
  expect: { kind: 'success' | 'tool_error' | 'rpc_error' }
}
const record = (value: unknown): Schema =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Schema : {}
const required = (schema: Schema): string[] =>
  Array.isArray(schema.required) ? schema.required.filter((s): s is string => typeof s === 'string') : []

function sample(schema: Schema, path: string, manual: string[], depth = 0): unknown {
  function placeholder() {
    manual.push(path)
    return '<REVIEW>'
  }
  if (depth > 4 || schema.$ref || schema.allOf || schema.oneOf || schema.anyOf) return placeholder()
  if ('const' in schema) return schema.const
  if (Array.isArray(schema.enum) && schema.enum.length) return schema.enum[0]
  if (schema.type === 'boolean') return true
  if (schema.type === 'null') return null
  if (schema.type === 'string') {
    const n = Number(schema.minLength ?? 1)
    if (schema.pattern || schema.format || n > 128 || n > Number(schema.maxLength ?? Infinity)) return placeholder()
    return 'x'.repeat(Math.max(0, n))
  }
  if (schema.type === 'integer' || schema.type === 'number') {
    if (schema.multipleOf || schema.exclusiveMinimum !== undefined || schema.exclusiveMaximum !== undefined) {
      return placeholder()
    }
    const min = Number(schema.minimum ?? -Infinity)
    const max = Number(schema.maximum ?? Infinity)
    const value = Math.min(max, Math.max(min, 1))
    return Number.isFinite(value) && min <= max && (schema.type !== 'integer' || Number.isInteger(value))
      ? value : placeholder()
  }
  if (schema.type === 'array') {
    if (schema.prefixItems || Number(schema.minItems ?? 0) > 1) return placeholder()
    return schema.minItems ? [sample(record(schema.items), path + '/0', manual, depth + 1)] : []
  }
  if (schema.type === 'object') {
    const props = record(schema.properties)
    return Object.fromEntries(required(schema).map(key => [
      key, sample(record(props[key]), path + '/' + key.replaceAll('~', '~0').replaceAll('/', '~1'), manual, depth + 1),
    ]))
  }
  return placeholder()
}

export async function generate(tools: Tool[], selected?: string, out?: string) {
  const cases: Draft[] = []
  const manual: string[] = []
  for (const { name, inputSchema } of tools) {
    if (selected !== undefined && name !== selected) continue
    const args = record(sample(inputSchema, name, manual))
    const add = (scenario: string, values: Schema, kind: Draft['expect']['kind']) => cases.push({
      name: (name + ' / ' + scenario).slice(0, 150), method: 'tools/call', params: { name, arguments: values }, expect: { kind },
    })
    add('valid input', args, 'success')
    const [key] = required(inputSchema)
    if (key !== undefined) {
      const missing = { ...args }
      delete missing[key]
      add('missing required field', missing, 'tool_error')
    }
    const props = record(inputSchema.properties)
    const field = key ?? Object.keys(props)[0]
    if (field !== undefined) {
      const type = record(props[field]).type
      if (typeof type !== 'string') manual.push(name + '/' + field + ' (choose an invalid type)')
      add('wrong type', { ...args, [field]: type === 'string' ? 1 : 'invalid' }, 'tool_error')
    }
  }
  let unknown = '__unknown_tool__'
  const names = new Set(tools.map(tool => tool.name))
  while (names.has(unknown)) unknown += '_'
  cases.push({
    name: 'Unknown tool', method: 'tools/call', params: { name: unknown, arguments: {} },
    expect: { kind: 'rpc_error' },
  })
  if (cases.length > 200) throw new CliError('MCP Test Lab accepts up to 200 cases. Select one tool with --tool.')
  if (out !== undefined) {
    try {
      await writeFile(out, JSON.stringify(cases, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'EEXIST') {
        throw new CliError('Refusing to overwrite an existing draft. Choose a new --out path.')
      }
      throw new CliError('Cannot create the draft. Check the --out directory and permissions.', 'setup_error')
    }
  }
  return { requiresReview: true, manual, cases, ...(out !== undefined && { file: out }) }
}
