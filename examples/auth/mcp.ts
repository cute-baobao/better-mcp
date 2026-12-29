import { randomBytes } from 'node:crypto'
import { betterAuth as createAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { bearer } from 'better-auth/plugins'
import { defineMcp } from '@redbao/better-mcp'
import { betterAuth } from '@redbao/better-mcp/better-auth'
import { z } from 'zod'

/** Isolated test app. Supply your application's Better Auth instance and permission store in production. */
export function createExample() {
  const db = { user: [], session: [] as { userId: string; expiresAt: Date }[], account: [], verification: [] }
  const auth = createAuth({
    baseURL: 'http://localhost:3000',
    secret: randomBytes(32).toString('base64url'),
    database: memoryAdapter(db),
    emailAndPassword: { enabled: true },
    session: { cookieCache: { enabled: true } },
    plugins: [bearer({ requireSignature: true })],
    telemetry: { enabled: false },
  })

  const editors = new Set<string>()
  const changes: string[] = []
  const mcp = defineMcp({
    name: 'notes',
    auth: betterAuth(auth, {
      scopes: ({ user }) => editors.has(user.id) ? ['notes:read', 'notes:write'] : ['notes:read'],
    }),
    tools: {
      profile: {
        scopes: ['notes:read'],
        execute: (_, ctx) => ({ name: ctx.user.name }),
      },
      rename: {
        scopes: ['notes:read', 'notes:write'],
        input: { title: z.string().min(1) },
        execute: ({ title }, ctx) => {
          changes.push(title)
          return { title, by: ctx.user.name }
        },
      },
    },
  })
  return { auth, mcp, editors, changes, db }
}
