import assert from 'node:assert/strict'
import { test } from 'node:test'
import { McpServer, WebStandardStreamableHTTPServerTransport, requireScopes } from '@modelcontextprotocol/server'
import { defineMcp } from '@redbao/better-mcp'
import { bearer } from '@redbao/better-mcp/auth'
import { z } from 'zod'

const info = { name: 'parity', version: '1' }
const protocolVersion = '2025-11-25'
const input = z.strictObject({ n: z.number() })
const rpc = (method: string, params?: object) => ({ jsonrpc: '2.0', id: 1, method, params })
const note = { jsonrpc: '2.0', method: 'notifications/initialized' }
const ping = rpc('ping')
const call = rpc('tools/call', { name: 'read', arguments: { n: 42 } })
const cases = {
  initialize: rpc('initialize', { protocolVersion, capabilities: {}, clientInfo: info }),
  list: rpc('tools/list'), ping, note, call,
  batch: [ping, { ...call, id: 2 }], singleton: [note, ping],
  missing: rpc('tools/call', { name: 'missing' }),
  invalid: rpc('tools/call', { name: 'read', arguments: { n: false } }),
  denied: rpc('tools/call', { name: 'write' }),
  progress: rpc('tools/call', { ...call.params, _meta: { progressToken: 'token' } }),
}

for (const [label, message] of Object.entries(cases)) {
  test('SDK parity / ' + label, async t => {
    let actualCalls = 0
    let expectedCalls = 0
    const mcp = defineMcp({
      ...info, http: { responseMode: 'json' },
      auth: bearer(() => ({ user: {}, scopes: ['read'] })),
      tools: {
        read: { input, execute: ({ n }) => { actualCalls++; return String(n) } },
        write: { scopes: ['write'], execute: () => { actualCalls++; return 'write' } },
      },
    })
    const sdk = new McpServer(info, { capabilities: { tools: { listChanged: false } } })
    t.after(() => Promise.all([mcp.close(), sdk.close()]))
    sdk.registerTool('read', { inputSchema: input }, ({ n }) => {
      expectedCalls++
      return { content: [{ type: 'text', text: String(n) }] }
    })
    if (label === 'denied') sdk.registerTool('write', { scopeChallenge: requireScopes('write') }, () => {
      expectedCalls++
      return { content: [] }
    })
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined, enableJsonResponse: true,
    })
    await sdk.connect(transport)
    const post = () => new Request('http://localhost/mcp', {
      method: 'POST', body: JSON.stringify(message),
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream',
        'mcp-protocol-version': protocolVersion, authorization: 'Bearer test' },
    })
    const reference = await transport.handleRequest(post(), {
      authInfo: { token: '', clientId: '', scopes: ['read'] },
    })
    const response = await mcp.fetch(post())
    assert.equal(response.status, reference.status)
    assert.equal(response.headers.get('content-type'), reference.headers.get('content-type'))
    assert.equal(actualCalls, expectedCalls)
    if (label === 'denied') {
      assert.equal(response.status, 403)
      assert.equal(actualCalls, 0)
    }
    if (response.status === 202) {
      assert.equal(await response.text(), '')
      assert.equal(await reference.text(), '')
      return
    }
    const actual = await response.json()
    const expected = await reference.json()
    if (label === 'singleton' && !Array.isArray(expected)) {
      // Keep batch shape even when the SDK unwraps its only reply.
      assert.deepEqual(actual, [expected])
    } else if (label === 'invalid') {
      // Do not echo SDK validation messages that might include raw inputs.
      assert.equal(actual.result.isError, true)
      assert.match(actual.result.content[0].text, /n: Expected number/)
      expected.result.content[0].text = actual.result.content[0].text
      assert.deepEqual(actual, expected)
    } else assert.deepEqual(actual, expected)
  })
}
