import { defineMcp, defineTool, type EdgeServer } from '@redbao/better-mcp/edge'
import { bearer } from '@redbao/better-mcp/auth'
import { trace } from '@redbao/better-mcp/middleware'
import { z } from 'zod'

const read = defineTool({
  input: { key: z.string() },
  execute: ({ key }, { signal }) => ({ key, aborted: signal.aborted }),
})
const edge: EdgeServer = defineMcp({
  name: 'worker', auth: bearer(() => ({ user: { id: 1 } })), middleware: [trace()],
  tools: {
    read,
    write: {
      scopes: ['write'], input: { size: z.number() },
      execute: ({ size }, ctx) => ctx.user.id + ctx.traceId + size.toFixed(),
    },
  },
})
const response: Promise<Response> = edge.fetch(new Request('http://localhost/mcp'))
const parsed: Promise<Response> = edge.fetchParsed(new Request('http://localhost/mcp'), {})
edge.close()
// @ts-expect-error edge has no Node listener
edge.listen(3000)
// @ts-expect-error edge has no stdio
edge.stdio()
// @ts-expect-error edge is fetch-only
edge.call('read')
// @ts-expect-error edge tools with scopes need a verified identity
defineMcp({ name: 'unsafe', tools: { save: { scopes: ['write'], execute: () => 1 } } })
