import { z } from 'zod'
import { defineMcp, defineTool } from '@redbao/better-mcp'
import { apiKey, bearer, defineAuth, type AuthenticatedContext, type AuthPlugin } from '@redbao/better-mcp/auth'
import { betterAuth } from '@redbao/better-mcp/better-auth'

type User = { id: string; role: 'reader' | 'editor' }
const session = {
  api: {
    async getSession({ headers }: { headers: Headers }) {
      if (!headers.has('cookie')) return null
      return { user: { id: '1', role: 'reader' } as User, session: { expiresAt: new Date(), id: '1' } }
    },
  },
}
const auth = betterAuth(session, {
  scopes: ({ user, session }) => user.role === 'editor' && session.id ? ['edit'] : [],
})
const typed: AuthPlugin<User> = auth
const standalone = defineTool({
  input: { title: z.string() },
  execute: ({ title }, ctx: AuthenticatedContext<User>) => ctx.user.id + title.toUpperCase(),
})
// @ts-expect-error This standalone tool requires an authenticated context
defineMcp({ name: 'no-session', tools: { standalone } })
// @ts-expect-error Tool grants need a server auth plugin
defineMcp({ name: 'no-issuer', tools: { edit: { scopes: ['write'], execute: () => 1 } } })
const server = defineMcp({
  name: 'typed',
  auth,
  context: async ({ user, request }) => ({ owner: user.id, route: request.url, user: 42 }),
  tools: {
    standalone,
    edit: {
      scopes: ['edit'],
      input: { value: z.number() },
      execute: ({ value }, ctx) => {
        const role: User['role'] = ctx.user.role
        const scopes: readonly string[] = ctx.scopes
        const url: string = ctx.request.url
        const owner: string = ctx.owner
        // @ts-expect-error Unknown identity field
        ctx.user.secret
        // @ts-expect-error Scopes are immutable
        ctx.scopes.push('admin')
        return value.toFixed(2)
      },
    },
    ping: defineTool({ scopes: ['read'], execute: () => 'ok' as const }),
  },
})
const response: Promise<Response> = server.fetch(new Request('https://example.test'))
// @ts-expect-error Authenticated calls require an HTTP request
server.call('edit', { value: 3 })
// @ts-expect-error Authenticated servers cannot run over stdio
server.stdio()

const key = apiKey(async (value, request) => value ? { user: { access: 12 } } : null)
defineMcp({ name: 'key', auth: key, tools: { info: { execute: (_, ctx) => ctx.user.access.toFixed() } } })
const token = bearer(value => value ? { user: { sub: 'a' } } : null)
defineMcp({ name: 'token', auth: token, tools: { info: { execute: (_, ctx) => ctx.user.sub.toLowerCase() } } })
const custom = defineAuth(request => ({ user: { tenant: request.url } }))
defineMcp({ name: 'custom', auth: custom, tools: { info: { execute: (_, ctx) => ctx.user.tenant } } })
// @ts-expect-error A plugin needs an authorize method
defineMcp({ name: 'missing', auth: {}, tools: {} })
// @ts-expect-error A scope is a string
defineTool({ scopes: [1], execute: () => 1 })
// @ts-expect-error No inferred identity for an unauthenticated server
defineMcp({ name: 'public', tools: { info: { execute: (_, ctx) => ctx.user.id } } })
