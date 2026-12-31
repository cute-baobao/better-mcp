import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { marked } from 'marked'

// Use the filename shown to the reader. Reordering the tutorial must not change which example runs.
export function middlewareExamples(language: 'en' | 'zh-CN') {
  const file = language === 'en' ? 'plugins.md' : 'plugins.zh-CN.md'
  const markdown = readFileSync(join(import.meta.dirname, '..', 'docs', file), 'utf8')
  const examples = new Map<string, string>()
  const names = ['greet.ts', 'identity.ts', 'log.ts', 'maintenance.ts', 'total.ts']
  for (const block of marked.lexer(markdown)) {
    if (block.type !== 'code' || block.lang !== 'ts') continue
    const name = block.text.match(/^\/\/ ([a-z]+\.ts)\n/)?.[1]
    assert.ok(name && names.includes(name) && !examples.has(name), file + ' needs a unique example filename')
    examples.set(name, block.text + '\n')
  }
  assert.deepEqual([...examples.keys()].sort(), names, file)
  return examples
}
