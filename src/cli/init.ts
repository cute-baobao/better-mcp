import { constants } from 'node:fs'
import { copyFile, lstat, open, readFile } from 'node:fs/promises'
import { CliError } from './lab.js'

const starter = new URL('../../examples/starter/', import.meta.url)
const instructions = 'AGENTS.md'

export async function init(withTools: boolean) {
  const files = withTools ? ['mcp.ts', 'mcp-cases.json'] : []
  for (const file of [...files, instructions]) {
    const info = await lstat(file).catch(error => {
      if (error.code !== 'ENOENT') throw error
    })
    if (info && (file !== instructions || !info.isFile())) {
      throw new CliError(`Refusing to overwrite ${file}. Use agent-init to add guidance only.`)
    }
  }
  const guidance = await readFile(new URL(instructions, starter), 'utf8')
  const { O_CREAT, O_APPEND, O_RDWR, O_NOFOLLOW, COPYFILE_EXCL } = constants
  const handle = await open(instructions, O_CREAT | O_RDWR | O_APPEND | O_NOFOLLOW)
  try {
    const current = await handle.readFile('utf8')
    for (const file of files) {
      await copyFile(new URL(file, starter), file, COPYFILE_EXCL)
    }
    if (!current.includes('<!-- better-mcp:start -->')) {
      await handle.writeFile((current ? '\n\n' : '') + guidance)
      files.push(instructions)
    }
    return { files }
  } finally {
    await handle.close()
  }
}
