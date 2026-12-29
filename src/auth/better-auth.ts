import type { AuthPlugin } from '../index.js'
import { defineAuth, type SessionOptions } from './index.js'

type Session = { user: object; session: { expiresAt: Date } }
type BetterAuthInstance<S extends Session> = {
  api: {
    getSession(input: {
      headers: Headers
      query: { disableCookieCache: boolean; disableRefresh: true }
    }): Promise<S | null>
  }
  options?: { database?: unknown; secondaryStorage?: unknown }
}

/** Adapt Better Auth's session API, including its optional bearer() plugin. */
export function betterAuth<S extends Session>(
  auth: BetterAuthInstance<S>,
  options: SessionOptions<S> = {},
): AuthPlugin<S['user']> {
  // A signed cookie is authoritative only when Better Auth has no server-side session store.
  const disableCookieCache = !auth.options || !!auth.options.database || !!auth.options.secondaryStorage
  return defineAuth(async request => {
    const headers = new Headers(request.headers)
    // An explicitly supplied invalid bearer must not fall back to an ambient browser session.
    if (headers.has('authorization')) headers.delete('cookie')
    const current = await auth.api.getSession({
      headers, query: { disableCookieCache, disableRefresh: true },
    })
    if (!current || !(current.session.expiresAt?.getTime() > Date.now())) return null
    return {
      user: current.user,
      expiresAt: current.session.expiresAt,
      scopes: await options.scopes?.(current) ?? [],
    }
  }, options)
}
