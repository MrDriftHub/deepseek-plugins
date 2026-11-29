import { readdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const workspace = fileURLToPath(new URL('../../', import.meta.url))
/** The plugins workspace owns build tooling; packaging never reads the Harness checkout. */
export const pluginsRoot = fileURLToPath(new URL('../', import.meta.url))

/** A planned package may contain only a Markdown file named after its directory. */
export async function isPackagePlaceholder(packageDir, name) {
  const entries = await readdir(packageDir, { withFileTypes: true })
  return entries.length === 1 && entries[0].isFile() && entries[0].name === `${name}.md`
}

/** Both surfaces use the same plugin workspace with separate test data. */
export function dshHome(host = 'web') {
  if (host === 'webpage' || host === 'web') return resolve(pluginsRoot, '.cache/dsh-home')
  if (host === 'desktop') return resolve(pluginsRoot, '.cache/desktop/dsh-home')
  throw new Error('Unknown DSH surface.')
}
