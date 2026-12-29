import { mcp } from './mcp.ts'

console.log(await mcp.call('ping'))
console.log(await mcp.call('add', { a: 2, b: 3 }))
console.log(await mcp.call('roll'))
console.log(await mcp.call('roll', { sides: 20 }))
console.log(await mcp.call('score', { player: 'Ada' }))
