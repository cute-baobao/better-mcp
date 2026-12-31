import assert from 'node:assert/strict'
import { mcp } from '../../examples/mcp.ts'

try {
  const total: number = await mcp.call('add', { a: 2, b: 3 })
  assert.equal(total, 5)
  assert.equal(await mcp.call('ping'), 'pong')
  assert.deepEqual(await mcp.call('score', { player: 'Ada' }), { player: 'Ada', points: 0, round: 3 })
  await assert.rejects(mcp.call('roll', { sides: 1 }))
  const response = await mcp.fetch(new Request('http://localhost/mcp', {
    method: 'POST',
    headers: { accept: 'application/json, text/event-stream', 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  }))
  assert.equal(response.status, 200)
  const event = (await response.text()).split('\n').find(line => line.startsWith('data: '))
  assert.ok(event)
  const { tools } = JSON.parse(event.slice(6)).result
  assert.deepEqual(tools.map((t: { name: string }) => t.name), ['ping', 'add', 'roll', 'score'])
  console.log(JSON.stringify({ total, tools }))
} finally {
  await mcp.close()
}
