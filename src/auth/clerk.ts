import type { AuthPlugin } from '../index.js'
import { defineAuth, type SessionOptions } from './index.js'
import type { Subject } from './claims.js'

type Session = { isAuthenticated: true; userId: string; tokenType: 'session_token' }
type ClerkClient<S extends Session> = {
  authenticateRequest(request: Request, options: {
    authorizedParties: string[]
    acceptsToken: 'session_token'
  }): Promise<{ isAuthenticated: boolean; toAuth(): S | { isAuthenticated: false } | null }>
}

/** Reuse a configured Clerk backend client to authenticate session tokens. */
export function clerk<S extends Session>(
  client: ClerkClient<S>,
  options: SessionOptions<S> & { authorizedParties: readonly [string, ...string[]] },
): AuthPlugin<Subject> {
  const authorizedParties = [...options.authorizedParties]
  if (!authorizedParties.length || authorizedParties.some(origin =>
    !/^https?:\/\//.test(origin) || new URL(origin).origin !== origin)) {
    throw new TypeError('Clerk requires an explicit list of allowed origins')
  }
  return defineAuth(async request => {
    const state = await client.authenticateRequest(request, { authorizedParties, acceptsToken: 'session_token' })
    const session = state.isAuthenticated && state.toAuth()
    if (!session || !session.isAuthenticated || session.tokenType !== 'session_token' || !session.userId) return null
    return { user: { id: session.userId }, scopes: await options.scopes?.(session) ?? [] }
  }, options)
}
