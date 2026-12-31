import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defineMcp } from '@redbao/better-mcp/edge'
import { bearer } from '@redbao/better-mcp/auth'
import { trace } from '@redbao/better-mcp/middleware'

test('edge exposes only detached Fetch handlers and close, preserving scopes and limits', async () => {
  const server = defineMcp({
    name: 'edge', http: { responseMode: 'json' }, middleware: [trace()],
    auth: bearer(token => ({ user: { name: 'reader' }, scopes: [token] })),
    tools: {
      read: { scopes: ['read'], execute: (_, ctx) => ({ name: ctx.user.name, id: ctx.traceId }) },
      big: { output: { maxBytes: 2 }, execute: () => 'long' },
    },
  })
  assert.deepEqual(Object.keys(server).sort(), ['close', 'fetch', 'fetchParsed'])
  const { fetch, fetchParsed, close } = server
  const call = (name: string) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name } })
  const request = (scope: string, body?: string) => new Request('http://localhost/mcp', {
    method: 'POST', headers: {
      accept: 'application/json', 'content-type': 'application/json', authorization: 'Bearer ' + scope,
    }, ...(body && { body }),
  })
  try {
    const read = await fetchParsed(request('read'), call('read'))
    const { result } = await read.json()
    assert.equal(result.structuredContent.name, 'reader')
    assert.ok(result.structuredContent.id)
    assert.equal((await fetchParsed(request('other'), call('read'))).status, 403)
    const fail = await fetch(request('read', JSON.stringify(call('big'))))
    assert.equal((await fail.json()).result.content[0].text, 'RESULT_TOO_LARGE')
  } finally {
    await Promise.all([close(), close()])
  }
  assert.equal((await fetchParsed(request('read'), call('read'))).status, 503)
})
