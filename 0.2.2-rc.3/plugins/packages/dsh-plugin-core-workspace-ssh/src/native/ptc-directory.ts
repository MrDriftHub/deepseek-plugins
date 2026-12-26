import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const installedScript = realpathSync(fileURLToPath(import.meta.resolve('@deepseek-ai/dsh-ptc-runtime-node/process')))

/** Stage the single, self-contained ESM entry on the Web container's local filesystem.
 * File-level Landlock grants on a host-mounted profile can fail through Docker's
 * fakeowner filesystem. The .mjs suffix keeps module mode without a package.json grant.
 */
export function createPtcDirectory() {
  const root = mkdtempSync('/tmp/ptc-')
  const cleanup = () => rmSync(root, { recursive: true, force: true })
  try {
    const bootstrap = root + '/process.mjs'
    const scratch = root + '/work'
    writeFileSync(bootstrap, readFileSync(installedScript), { flag: 'wx', mode: 0o400 })
    mkdirSync(scratch, { mode: 0o700 })
    return { bootstrap, scratch, cleanup }
  } catch (error) {
    cleanup()
    throw error
  }
}
