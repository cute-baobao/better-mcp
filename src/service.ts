import { protect, scopesOf } from './access.js'
import { DefinitionError } from './definition.js'
import type { AuthPlugin, BaseContext, HttpOptions } from './index.js'
import { Lifetime } from './lifetime.js'
import { createHttpHandler } from './transport.js'
import { compileTools, type ContextFactory } from './tools.js'

export type Configuration = {
  name: string
  version?: string
  http?: HttpOptions
  tools: unknown
  middleware?: unknown
  auth?: AuthPlugin<object>
  context?(ctx: BaseContext): ReturnType<ContextFactory>
}

export function createService({ name, version = '0.0.1', tools, context, auth, http, middleware }: Configuration) {
  if (typeof name !== 'string' || !name.trim()) throw new TypeError('A server name is required')
  if (typeof version !== 'string' || !version.trim()) throw new TypeError('Invalid server version')
  if (context !== undefined && typeof context !== 'function') throw new TypeError('Invalid context factory')
  const registry = compileTools(tools, context, middleware)
  const requiredScopes = auth && scopesOf(auth.requiredScopes)
  for (const tool of registry.values()) {
    if (!auth && tool.scopes.length) {
      throw new DefinitionError('AUTH_REQUIRED', tool.name,
        `Tool "${tool.name}" declares scopes but no auth plugin is configured`)
    }
  }
  const lifetime = new Lifetime()

  const service = { name, version, registry, lifetime, requiredScopes }
  const handler = createHttpHandler(service, http)
  const dispatch = auth === undefined ? handler.fetch : protect(auth, handler)
  async function handle(request: Request, supplied?: { parsedBody: unknown }) {
    if (lifetime.signal.aborted) return new Response(null, { status: 503 })
    const origin = request.headers.get('origin')
    if (origin !== null && origin !== new URL(request.url).origin) {
      return new Response('Forbidden origin', { status: 403 })
    }
    if (request.method !== 'POST') {
      return new Response(null, { status: 405, headers: { Allow: 'POST' } })
    }
    return dispatch(request, supplied)
  }

  const fetch = (request: Request) => handle(request)

  let closing: Promise<void> | undefined
  function close() {
    if (!closing) {
      lifetime.close()
      closing = handler.close()
    }
    return closing
  }
  return {
    service, fetch, close,
    fetchParsed: (request: Request, parsedBody: unknown) => handle(request, { parsedBody }),
  }
}
