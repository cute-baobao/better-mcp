import type { AuthPlugin } from '../index.js'
import { defineAuth, type MaybePromise, type SessionOptions } from './index.js'

type Session = { user?: object | null; expires: string }

/** Supply a server-side Auth.js session reader, e.g. authJs(() => auth()). */
export function authJs<S extends Session>(
  readSession: (request: Request) => MaybePromise<S | null>,
  options: SessionOptions<S> = {},
): AuthPlugin<NonNullable<S['user']>> {
  return defineAuth<NonNullable<S['user']>>(async request => {
    const session = await readSession(request)
    if (!session?.user) return null
    const expiresAt = new Date(session.expires)
    if (!(expiresAt.getTime() > Date.now())) return null
    return { user: session.user, expiresAt, scopes: await options.scopes?.(session) ?? [] }
  }, options)
}
