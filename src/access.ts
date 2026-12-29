import type { AuthInfo, McpHttpHandler as SdkHandler } from '@modelcontextprotocol/server'
import type { AuthPlugin } from './index.js'
import { publicAuthUrl } from './auth/url.js'

// OAuth scope-token (RFC 6749 section 3.3). These values may reach response headers.
export function scopesOf(scopes: unknown): string[] {
  if (scopes === undefined) return []
  if (!Array.isArray(scopes)) throw new TypeError('Expected an array of scopes')
  const unique = new Set<string>()
  for (const scope of scopes) {
    if (typeof scope !== 'string' || !/^[\x21\x23-\x5b\x5d-\x7e]+$/.test(scope)) {
      throw new TypeError('Invalid scope')
    }
    unique.add(scope)
  }
  return [...unique]
}

export function identityOf(authInfo?: AuthInfo) {
  return authInfo && { user: authInfo.extra?.user, scopes: Object.freeze([...authInfo.scopes]) }
}

export async function denied(status: 401 | 403, scopes: string[], resourceMetadataUrl?: string) {
  const { OAuthError, OAuthErrorCode, bearerAuthChallengeResponse } = await import('./sdk.js')
  const error = status === 401
    ? new OAuthError(OAuthErrorCode.InvalidToken, 'Invalid or missing credentials')
    : new OAuthError(OAuthErrorCode.InsufficientScope, 'Insufficient scope')
  return bearerAuthChallengeResponse(error, {
    requiredScopes: scopes,
    ...(resourceMetadataUrl && { resourceMetadataUrl }),
  })
}

export function protect(auth: AuthPlugin<object>, handler: Pick<SdkHandler, 'fetch'>) {
  if (!auth || typeof auth.authorize !== 'function') throw new TypeError('Invalid auth plugin')
  const required = scopesOf(auth.requiredScopes)
  const metadata = auth.resourceMetadataUrl
  if (metadata !== undefined) publicAuthUrl(metadata)
  const cacheControl = 'private, no-store, no-transform'
  return async (request: Request, supplied?: { parsedBody: unknown }) => {
    try {
      const response = await auth.authorize(request, async identity => {
        if (!identity?.user || typeof identity.user !== 'object') return denied(401, required, metadata)
        const { expiresAt } = identity
        if (expiresAt !== undefined && (!(expiresAt instanceof Date) || !(expiresAt.getTime() > Date.now()))) {
          return denied(401, required, metadata)
        }
        const scopes = scopesOf(identity.scopes)
        if (!required.every(scope => scopes.includes(scope))) return denied(403, required, metadata)

        // Carry verified identity on this request only. Never copy cookies or bearer credentials into SDK metadata.
        const authInfo: AuthInfo = {
          clientId: identity.clientId ?? '',
          token: '',
          scopes,
          extra: { user: identity.user },
          ...(metadata && { resourceMetadataUrl: metadata }),
        }
        return handler.fetch(request, { ...supplied, authInfo })
      })
      if (response instanceof Response) {
        // Preserve streaming bodies and challenges, including immutable provider responses.
        const headers = new Headers(response.headers)
        headers.set('cache-control', cacheControl)
        return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
      }
    } catch {
      // Provider errors may contain credentials or database details.
    }
    return Response.json({ error: 'server_error' }, { status: 500, headers: { 'cache-control': cacheControl } })
  }
}
