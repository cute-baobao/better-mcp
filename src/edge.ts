import type { DefineMcp } from './contract.js'
import { definitions } from './definition.js'
import { createService, type Configuration } from './service.js'

export {
  defineMiddleware, defineTool, ToolError,
  type AuthIdentity, type AuthPlugin, type AuthenticatedContext, type BaseContext,
  type HttpOptions, type McpHttpHandler, type Middleware, type MiddlewareContext, type Next,
  type ToolAnnotations, type ToolErrorCode, type ToolOutput,
  type EdgeServer,
} from './contract.js'

function createEdgeServer(config: Configuration) {
  const { service, fetch, fetchParsed, close } = createService(config)
  const server = { fetch, fetchParsed, close }
  definitions.set(server, { authenticated: !!config.auth, registry: service.registry })
  return server
}

/** A detached Fetch handler for edge runtimes. */
export const defineMcp = createEdgeServer as DefineMcp<true>
