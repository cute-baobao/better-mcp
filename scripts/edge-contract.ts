import assert from 'node:assert/strict'

export type Send = (path: string, init?: RequestInit) => Promise<Response>

export async function edgeContract(send: Send) {
  const passed: string[] = []
  const check = async (label: string, fn: () => Promise<void>) => {
    try { await fn(); passed.push(label) }
    catch (error) { throw new Error('Edge check failed: ' + label, { cause: error }) }
  }
  let id = 0
  const rpc = (method: string, params = {}) => ({ jsonrpc: '2.0', id: ++id, method, params })
  const call = (name: string, args = {}, extra = {}) => rpc('tools/call', { name, arguments: args, ...extra })
  const post = (route: string, value: unknown, headers: Record<string, string> = {}) => send('/' + route, {
    method: 'POST', headers: {
      'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers,
    }, body: typeof value === 'string' ? value : JSON.stringify(value),
  })
  const json = async (promise: Promise<Response>, status = 200) => {
    const response = await promise
    const body = await response.text()
    assert.equal(response.status, status, body.slice(0, 256))
    assert.match(response.headers.get('content-type') ?? '', /application\/json/)
    return JSON.parse(body)
  }
  const health = () => json(send('/health'))
  await check('Fetch-only surface', async () => {
    assert.deepEqual((await health()).methods, ['close', 'fetch', 'fetchParsed'])
  })
  await check('legacy initialization and notification', async () => {
    const init = rpc('initialize', {
      protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'edge-test', version: '1' },
    })
    const message = await json(post('mcp', init))
    assert.equal(message.id, init.id)
    assert.equal(message.result.serverInfo.name, 'edge')
    assert.equal(message.result.protocolVersion, '2025-11-25')
    const ready = await post('mcp', { jsonrpc: '2.0', method: 'notifications/initialized' })
    assert.equal(ready.status, 202)
    assert.equal(await ready.text(), '')
  })
  await check('discovery, JSON and pre-parsed calls', async () => {
    const list = await json(post('mcp', rpc('tools/list')))
    assert.deepEqual(list.result.tools[0].inputSchema.required, ['n'])
    for (const route of ['mcp', 'parsed']) {
      const message = call('echo', { n: 42 })
      const reply = await json(post(route, message))
      assert.equal(reply.id, message.id)
      assert.deepEqual(reply.result.structuredContent, { n: 42 })
    }
  })
  await check('SSE body and closure', async () => {
    const response = await post('sse', call('echo', { n: 3 }))
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-type') ?? '', /^text\/event-stream/)
    const data = (await response.text()).split('data: ')[1]
    assert.ok(data)
    assert.equal(JSON.parse(data).result.structuredContent.n, 3)
  })
  await check('batch, notification and SDK progress', async () => {
    const single = await json(post('mcp', [rpc('ping'), { jsonrpc: '2.0', method: 'notifications/initialized' }]))
    assert.ok(Array.isArray(single))
    assert.equal(single.length, 1)
    const batch = await json(post('mcp', [call('echo', { n: 1 }), call('echo', { n: 2 })]))
    assert.deepEqual(batch.map((r: { result: { structuredContent: { n: number } } }) =>
      r.result.structuredContent.n).sort(), [1, 2])
    const progress = await json(post('mcp', call('echo', { n: 3 }, { _meta: { progressToken: 7 } })))
    assert.equal(progress.result.structuredContent.n, 3)
  })
  await check('modern tool envelope and header validation', async () => {
    const version = '2026-07-28'
    const message = call('echo', { n: 42 }, { _meta: {
      'io.modelcontextprotocol/protocolVersion': version,
      'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' },
      'io.modelcontextprotocol/clientCapabilities': {},
    } })
    const headers = { 'mcp-method': 'tools/call', 'mcp-name': 'echo', 'mcp-protocol-version': version }
    const { result } = await json(post('mcp', message, headers))
    assert.equal(result.resultType, 'complete')
    assert.equal(result.structuredContent.n, 42)
    const invalid = await post('mcp', message, { ...headers, 'mcp-name': 'invalid' })
    assert.equal(invalid.status, 400)
    await invalid.text()
  })
  await check('parse, validation, size and unknown-tool errors', async () => {
    assert.equal((await json(post('mcp', '{'), 400)).error.code, -32700)
    assert.equal((await json(post('mcp', call('unknown')))).error.code, -32602)
    const invalid = await json(post('mcp', call('echo', { n: 'private-value' })))
    assert.equal(invalid.result.isError, true)
    assert.doesNotMatch(JSON.stringify(invalid), /private-value/)
    assert.equal((await json(post('mcp', call('large')))).result.content[0].text, 'RESULT_TOO_LARGE')
  })
  await check('Request.signal cancels with one empty 499', async () => {
    assert.deepEqual(await json(post('cancel', call('cancel'))), { status: 499, observed: 1, body: '' })
  })
  for (const plugin of ['bearer', 'key', 'custom', 'session']) {
    const headers = (role: string): Record<string, string> => plugin === 'bearer'
      ? { authorization: 'Bearer ' + role } : { [plugin === 'key' ? 'x-api-key' : 'x-test-role']: role }
    await check(plugin + ' 401/403, discovery, isolation and verified write', async () => {
      const start = (await health()).writes
      const anonymous = await post(plugin, call('save'))
      assert.equal(anonymous.status, 401)
      await anonymous.text()
      const visible = await json(post(plugin, rpc('tools/list'), headers('read')))
      assert.deepEqual(visible.result.tools.map((tool: { name: string }) => tool.name), ['me'])
      const denied = await post(plugin, call('save'), headers('read'))
      assert.equal(denied.status, 403)
      await denied.text()
      assert.equal((await health()).writes, start)
      const traces = await Promise.all(Array.from({ length: 20 }, async (_, i) => {
        const role = i % 2 ? 'write' : 'read'
        const result = (await json(post(plugin, call('me'), headers(role)))).result.structuredContent
        assert.equal(result.actor, role)
        return result.trace
      }))
      assert.equal(new Set(traces).size, 20)
      const saved = (await json(post(plugin, call('save'), headers('write')))).result.structuredContent
      assert.deepEqual(saved, { actor: 'write', writes: start + 1 })
    })
  }
  return passed
}
