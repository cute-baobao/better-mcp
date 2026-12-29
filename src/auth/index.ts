import type { AuthIdentity, AuthPlugin } from '../index.js'
import { denied, scopesOf } from '../access.js'
import { publicAuthUrl } from './url.js'

export type { AuthIdentity, AuthPlugin, AuthenticatedContext } from '../index.js'
export type MaybePromise<T> = T | Promise<T>
export type VerifyCredential<User extends object> =
  (credential: string, request: Request) => MaybePromise<AuthIdentity<User> | null>

export type AuthOptions = {
  /** Minimum permissions for the whole endpoint, including discovery. */
  requiredScopes?: readonly string[]
  /** Public, preconfigured RFC 9728 metadata URL to advertise on challenges. */
  resourceMetadataUrl?: string
}

export type SessionOptions<Session> = AuthOptions & {
  scopes?: (session: Session) => MaybePromise<readonly string[]>
}

/** Return null for invalid credentials. Unexpected errors fail closed. */
export function defineAuth<User extends object>(
  verify: (request: Request) => MaybePromise<AuthIdentity<User> | null>,
  options: AuthOptions = {},
): AuthPlugin<User> {
  const requiredScopes = scopesOf(options.requiredScopes)
  const metadata = options.resourceMetadataUrl === undefined ? undefined : publicAuthUrl(options.resourceMetadataUrl).href
  return {
    requiredScopes,
    ...(metadata && { resourceMetadataUrl: metadata }),
    async authorize(request, allow) {
      const identity = await verify(request)
      if (!identity) return denied(401, requiredScopes, metadata)
      return allow(identity)
    },
  }
}

/** Verify a single Bearer credential using the application's own lookup or introspection. */
export function bearer<User extends object>(
  verify: VerifyCredential<User>,
  options?: AuthOptions,
): AuthPlugin<User> {
  return defineAuth(request => {
    const header = request.headers.get('authorization') ?? ''
    const token = /^Bearer +([a-zA-Z0-9._~+/-]+=*)$/i.exec(header)?.[1]
    return token ? verify(token, request) : null
  }, options)
}

/** Read one API key from a header. Query strings and cookies are never used. */
export function apiKey<User extends object>(
  verify: VerifyCredential<User>,
  options: Pick<AuthOptions, 'requiredScopes'> & { header?: string } = {},
): AuthPlugin<User> {
  const header = options.header ?? 'x-api-key'
  if (!/^[!#$%&'*+.^_`|~0-9a-z-]+$/i.test(header)) throw new TypeError('Invalid API key header')
  return {
    requiredScopes: scopesOf(options.requiredScopes),
    async authorize(request, allow) {
      const key = request.headers.get(header)
      const identity = key && !key.includes(',') ? await verify(key, request) : null
      const response = identity ? await allow(identity) : null
      if (response && response.status !== 401 && response.status !== 403) return response
      const status = response?.status ?? 401
      return Response.json({ error: status === 401 ? 'unauthorized' : 'insufficient_scope' }, {
        status, headers: { 'WWW-Authenticate': 'ApiKey' },
      })
    },
  }
}
