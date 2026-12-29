import type { AuthIdentity } from '../index.js'
import { scopesOf } from '../access.js'

export type Subject = { readonly id: string }

/** Convert already verified user access-token claims into a minimal MCP identity. */
export function identityFromClaims(claims: Record<string, unknown>): AuthIdentity<Subject> | null {
  if (typeof claims.sub !== 'string' || !claims.sub.trim() ||
      typeof claims.exp !== 'number' || !Number.isFinite(claims.exp)) return null
  if (claims.scope !== undefined && typeof claims.scope !== 'string') return null
  const client = claims.azp ?? claims.client_id
  try {
    return {
      user: { id: claims.sub },
      scopes: scopesOf(claims.scope ? claims.scope.split(' ') : []),
      expiresAt: new Date(claims.exp * 1000),
      ...(typeof client === 'string' && { clientId: client }),
    }
  } catch {
    return null
  }
}
