import { ToolAnnotationsSchema } from '@modelcontextprotocol/core'
import type { StandardSchemaWithJSON, Tool } from '@modelcontextprotocol/server'
import { parseAsync, strictObject, toJSONSchema, ZodError, type ZodRawShape } from 'zod'
import { $ZodObject, $ZodType } from 'zod/v4/core'
import type { BaseContext } from './index.js'
import { DefinitionError, validName } from './definition.js'
import { outputOptions, withLimits } from './limits.js'
import { layers, runMiddleware, type RegisteredMiddleware } from './middleware.js'
import { scopesOf, type identityOf } from './access.js'

export type ContextFactory = (ctx: BaseContext) => object | Promise<object>

function isRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function inputSchema(input: unknown): $ZodObject {
  if (input === undefined) return emptyInput
  if (input instanceof $ZodObject) return input
  if (!isRecord(input) || !Object.values(input).every(field => field instanceof $ZodType)) {
    throw new TypeError('Expected a Zod field map or z.object(...)')
  }
  return strictObject(input as ZodRawShape)
}

const emptyInput = strictObject({})
const emptyJson = toJSONSchema(emptyInput, { io: 'input' })

function compileTool(name: string, definition: unknown, global: readonly RegisteredMiddleware[], context?: ContextFactory) {
  if (!validName(name)) {
    throw new DefinitionError('INVALID_TOOL_NAME', name, `Invalid or reserved MCP tool name "${name}"`)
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
  const annotations = spec.annotations === undefined ? undefined : ToolAnnotationsSchema.safeParse(spec.annotations)
  if (annotations && !annotations.success) throw new TypeError(`Invalid annotations for tool "${name}"`)
  const metadata = {
    ...(description !== undefined && { description }),
    ...(annotations && { annotations: annotations.data }),
  }

  let schema: $ZodObject
  let json: typeof emptyJson
  try {
    schema = inputSchema(spec.input)
    json = schema === emptyInput ? emptyJson : toJSONSchema(schema, { io: 'input' })
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : 'Invalid input schema'
    throw new DefinitionError('INVALID_SCHEMA', name, message, cause)
  }
  const parse = (raw: unknown = {}) => parseAsync(schema, raw)

  async function validate(raw: unknown) {
    try {
      return { value: await parse(raw) }
    } catch (error) {
      if (!(error instanceof ZodError)) throw new Error('Input validation failed')
      return {
        issues: error.issues.map(issue => ({
          path: issue.path,
          message: issue.code === 'invalid_type' ? `Expected ${issue.expected}` : issue.code,
        })),
      }
    }
  }

  // The SDK calls Standard Schema validation before invoking the handler.
  // Use the very same async parse as call() and never run transforms twice.
  const wireSchema: StandardSchemaWithJSON = {
    '~standard': {
      ...schema['~standard'],
      jsonSchema: { input: () => json, output: () => toJSONSchema(schema) },
      validate,
    },
  }

  const chain = [...global, ...layers(spec.middleware)]
  async function run(parsed: unknown, base: BaseContext): Promise<unknown> {
    base.signal.throwIfAborted()
    if (!context && !chain.length) return execute(parsed, base)
    const extra = context ? await context(base) : {}
    if (chain.length) return runMiddleware(name, chain, base, extra, parsed, ctx => execute(parsed, ctx))
    base.signal.throwIfAborted()
    const ctx = { ...extra, ...base }
    if (!base.request) delete ctx.request
    return execute(parsed, ctx)
  }

  const definitionForList = {
    name, ...metadata,
    inputSchema: json as Tool['inputSchema'],
  }
  const requiresHeaders = schema !== emptyInput && JSON.stringify(json).includes('"x-mcp-header"')
  return {
    name, metadata, scopes, requiresHeaders, definitionForList, wireSchema, parse, validate,
    output: outputOptions(spec.output), run: withLimits(spec, run),
  }
}

export type CompiledTool = ReturnType<typeof compileTool>

export function allowed(tool: CompiledTool, identity: ReturnType<typeof identityOf>) {
  return !tool.scopes.length || !!identity && tool.scopes.every(scope => identity.scopes.includes(scope))
}

export function listTools(registry: ReadonlyMap<string, CompiledTool>, identity: ReturnType<typeof identityOf>) {
  const tools = []
  for (const tool of registry.values()) {
    if (allowed(tool, identity)) tools.push(tool.definitionForList)
  }
  return { tools }
}

export function compileTools(tools: unknown, context?: ContextFactory, middleware?: unknown) {
  const global = layers(middleware)
  if (!isRecord(tools)) throw new TypeError('Expected tools to be an object keyed by tool name')
  const registry = new Map<string, CompiledTool>()
  for (const [name, definition] of Object.entries(tools)) {
    try {
      registry.set(name, compileTool(name, definition, global, context))
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Invalid tool definition'
      const code = cause instanceof DefinitionError ? cause.code : 'INVALID_TOOL'
      throw new DefinitionError(code, name, `Cannot register "${name}": ${message}`, cause)
    }
  }
  return registry
}
