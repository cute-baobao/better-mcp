import { specTypeSchemas, type StandardSchemaWithJSON, type Tool } from '@modelcontextprotocol/server'
import { z } from 'zod'
import type { BaseContext } from './index.js'
import { scopesOf } from './access.js'

export type ContextFactory = (ctx: BaseContext) => object | Promise<object>

function isRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function inputSchema(input: unknown): z.ZodObject {
  if (input === undefined) return z.strictObject({})
  if (input instanceof z.ZodObject) return input
  if (!isRecord(input) || !Object.values(input).every(field => field instanceof z.ZodType)) {
    throw new TypeError('Expected a Zod field map or z.object(...)')
  }
  return z.strictObject(input as z.ZodRawShape)
}

function compileTool(name: string, definition: unknown, context?: ContextFactory) {
  if (!/^[A-Za-z0-9_.-]{1,128}$/.test(name) || name in Object.prototype) {
    throw new TypeError(`Invalid or reserved MCP tool name "${name}"`)
  }
  const spec = typeof definition === 'function'
    ? { execute: () => definition() }
    : definition
  if (!isRecord(spec) || typeof spec.execute !== 'function') {
    throw new TypeError(`Tool "${name}" needs a function or an execute method`)
  }
  if ('name' in spec) throw new TypeError(`Use the tools key "${name}" instead of a name field`)
  const { execute, description } = spec
  const scopes = scopesOf(spec.scopes)
  if (description !== undefined && typeof description !== 'string') {
    throw new TypeError(`Tool "${name}" needs a string description`)
  }
  const annotations = spec.annotations === undefined ? undefined
    : specTypeSchemas.ToolAnnotations['~standard'].validate(spec.annotations)
  if (annotations?.issues) throw new TypeError(`Invalid annotations for tool "${name}"`)
  const metadata = {
    ...(description !== undefined && { description }),
    ...(annotations && { annotations: annotations.value }),
  }

  const schema = inputSchema(spec.input)
  const json = z.toJSONSchema(schema, { io: 'input' })
  const parse = (raw: unknown = {}) => schema.parseAsync(raw)

  // The SDK calls Standard Schema validation before invoking the handler.
  // Use the very same async parse as call() and never run transforms twice.
  const wireSchema: StandardSchemaWithJSON = {
    '~standard': {
      ...schema['~standard'],
      jsonSchema: { ...schema['~standard'].jsonSchema, input: () => json },
      async validate(raw: unknown) {
        try {
          return { value: await parse(raw) }
        } catch (error) {
          if (!(error instanceof z.ZodError)) throw new Error('Input validation failed')
          return {
            issues: error.issues.map(issue => ({
              path: issue.path,
              message: issue.code === 'invalid_type' ? `Expected ${issue.expected}` : issue.code,
            })),
          }
        }
      },
    },
  }

  async function run(parsed: unknown, base: BaseContext): Promise<unknown> {
    base.signal.throwIfAborted()
    const extra = await context?.(base)
    base.signal.throwIfAborted()
    const ctx = { ...extra, ...base }
    if (!base.request) delete ctx.request
    return execute(parsed, ctx)
  }

  const definitionForList = {
    name, ...metadata,
    inputSchema: json as Tool['inputSchema'],
  }
  return { name, metadata, scopes, definitionForList, wireSchema, parse, run }
}

export function compileTools(tools: unknown, context?: ContextFactory) {
  if (!isRecord(tools)) throw new TypeError('Expected tools to be an object keyed by tool name')
  const registry = new Map<string, ReturnType<typeof compileTool>>()
  for (const [name, definition] of Object.entries(tools)) {
    try {
      registry.set(name, compileTool(name, definition, context))
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Invalid tool definition'
      throw new TypeError(`Cannot register "${name}": ${message}`, { cause })
    }
  }
  return registry
}
