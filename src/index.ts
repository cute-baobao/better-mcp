import type { DefineMcp } from './contract.js'
import { createServer } from './server.js'

export {
  defineMiddleware, defineTool, ToolError,
  type AuthIdentity, type AuthPlugin, type AuthenticatedContext, type BaseContext,
  type HttpOptions, type McpHttpHandler, type Middleware, type MiddlewareContext, type Next,
  type ToolAnnotations, type ToolErrorCode, type ToolOutput,
  type HttpServer, type Server,
} from './contract.js'

/** Declare typed MCP tools for local calls, HTTP and stdio. */
export const defineMcp = createServer as DefineMcp<false>
