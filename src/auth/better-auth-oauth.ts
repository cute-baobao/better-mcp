import { requireMcpAuth, type RequireMcpAuthOptions } from '@better-auth/mcp'
import { getOAuthProtectedResourceMetadataUrl } from '@modelcontextprotocol/server'
import type { AuthPlugin } from '../index.js'
import { denied, scopesOf } from '../access.js'
import { publicAuthUrl } from './url.js'
import { identityFromClaims, type Subject } from './claims.js'

type OAuthOptions = Omit<RequireMcpAuthOptions, 'resource' | 'isScopeSatisfied'> & {
  /** Same canonical MCP resource as the Better Auth mcp() plugin. */
  resource: string
}

/** Verify audience-bound access tokens with Better Auth's official OAuth resource server. */
export function betterAuthOAuth(
  auth: Parameters<typeof requireMcpAuth>[0],
  options: OAuthOptions,
): AuthPlugin<Subject> {
  const requiredScopes = scopesOf(options.requiredScopes)
  const resource = publicAuthUrl(options.resource)
  if (options.resource.includes('?')) throw new TypeError('MCP resource URL must not contain a query')
  const resourceMetadataUrl = getOAuthProtectedResourceMetadataUrl(resource)
  const settings = { ...options, requiredScopes }
  if (options.challengeScopes) settings.challengeScopes = scopesOf(options.challengeScopes)
  return {
    requiredScopes,
    resourceMetadataUrl,
    async authorize(request, allow) {
      const verify = requireMcpAuth(auth, async (_, claims) => {
        const identity = identityFromClaims(claims)
        return identity ? allow(identity) : denied(401, requiredScopes, resourceMetadataUrl)
      }, settings)
      return verify(request)
    },
  }
}
