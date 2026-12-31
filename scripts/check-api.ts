import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { publicApi } from './public-api.ts'

const root = resolve(import.meta.dirname, '..')
const current = publicApi(root)
const baseline = JSON.parse(readFileSync(resolve(root, 'docs/api-0.1.json'), 'utf8'))
assert.deepEqual(current, baseline, 'Review the public API change against the 0.1.x compatibility policy')
console.log('Verified', Object.keys(current.surface).length, 'entry points,', current.commands.length,
  'CLI commands and', current.toolErrorCodes.length, 'tool error codes.')
