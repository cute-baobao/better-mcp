import { errors, jwtVerify, type JWTVerifyGetKey, type KeyInput } from 'jose'
import type { AuthPlugin } from '../index.js'
import { bearer, type AuthOptions } from './index.js'
import { identityFromClaims, type Subject } from './claims.js'

export type JwtOptions = AuthOptions & {
  key: KeyInput | JWTVerifyGetKey
  issuer: string
  audience: string
  algorithms: readonly [string, ...string[]]
  /** Expected access token type. Defaults to at+jwt. */
  typ?: string
}

/** Validate signed bearer JWT access tokens against explicit server-side trust settings. */
export function jwt(options: JwtOptions): AuthPlugin<Subject> {
  const { key, issuer, audience, algorithms, typ = 'at+jwt' } = options
  if (!key || !issuer?.trim() || !audience?.trim() || !typ?.trim() ||
      !Array.isArray(algorithms) || !algorithms.length || algorithms.some(alg => !alg || alg === 'none')) {
    throw new TypeError('JWT authentication requires a key, issuer, audience, type and allowed algorithms')
  }
  const verification = { issuer, audience, typ, algorithms: [...algorithms], requiredClaims: ['sub', 'exp'] }
  return bearer(async token => {
    try {
      const { payload } = await jwtVerify(token, key, verification)
      // A sender-constrained token also needs proof of possession.
      if (payload.cnf !== undefined) return null
      return identityFromClaims(payload)
    } catch (error) {
      if (error instanceof errors.JOSEError) return null
      throw error
    }
  }, options)
}
