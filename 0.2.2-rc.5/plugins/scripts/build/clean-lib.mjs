// A TypeScript rebuild must not package files from removed entry points.
import { readFile, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = process.cwd()
const packages = fileURLToPath(new URL('../../packages', import.meta.url))
const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
if (dirname(root) !== packages || basename(root) !== manifest.name || !manifest.name.startsWith('dsh-plugin-')) {
  throw new Error('Run clean-lib in a plugin directory')
}
await rm(join(root, 'lib'), { recursive: true, force: true })
