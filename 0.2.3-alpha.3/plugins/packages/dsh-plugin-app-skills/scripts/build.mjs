import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, readdirSync, rmSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join } from 'node:path'

const root = fileURLToPath(new URL('../', import.meta.url))
const pluginsRoot = fileURLToPath(new URL('../../../', import.meta.url))
const require = createRequire(join(pluginsRoot, 'package.json'))
const client = fileURLToPath(new URL('../../../scripts/build/client.mjs', import.meta.url))
const tsc = require.resolve('typescript/bin/tsc')
const tsx = require.resolve('tsx/esm')
const mode = process.argv[2]

function run(args) {
  const child = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit', windowsHide: true })
  if (child.error) throw child.error
  if (child.status !== 0) process.exit(child.status ?? 1)
}

// The package ships lib/ as a whole. Retired module paths must not survive a rebuild.
if (mode !== '--check') rmSync(join(root, 'lib'), { recursive: true, force: true })
run([tsc, '-p', 'tsconfig.host.json', ...(mode === '--check' ? ['--noEmit'] : [])])
run([client, ...(mode === '--check' ? ['--check'] : [])])
if (mode === '--test') {
  if (existsSync(join(root, 'tests/client/setup.ts'))) run([client, '--test'])
  const tests = readdirSync(join(root, 'tests')).filter(name => /\.(?:test|spec)\.(?:mjs|ts)$/.test(name))
  if (!tests.length) throw new Error('No skill marketplace tests found')
  run(['--import', pathToFileURL(tsx).href, '--test', ...tests.map(name => join('tests', name))])
}
