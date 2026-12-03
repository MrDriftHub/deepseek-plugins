import { spawnSync } from 'node:child_process'

// Reuse the invoking pnpm; a bare `pnpm` can resolve to a different global version.
const entry = process.env.npm_execpath
if (!entry) throw new Error('Run this command through dev.ps1 or pnpm run.')
const script = /\.[cm]?js$/i.test(entry)
const args = process.argv.slice(2)
const result = spawnSync(script ? process.execPath : entry, script ? [entry, ...args] : args, {
  stdio: 'inherit',
})
if (result.error) throw result.error
process.exitCode = result.status ?? 1
