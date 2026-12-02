import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join } from 'node:path'

const root = fileURLToPath(new URL('../', import.meta.url))
const pluginsRoot = fileURLToPath(new URL('../../../', import.meta.url))
const require = createRequire(join(pluginsRoot, 'package.json'))
const client = fileURLToPath(new URL('../../../scripts/build-client-plugin.mjs', import.meta.url))
const tsc = require.resolve('typescript/bin/tsc')
const tsx = require.resolve('tsx/esm')
const mode = process.argv[2]

function run(args) {
  const child = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit', windowsHide: true })
  if (child.error) throw child.error
  if (child.status !== 0) process.exit(child.status ?? 1)
}

run([tsc, '-p', 'tsconfig.host.json', ...(mode === '--check' ? ['--noEmit'] : [])])
run([client, ...(mode === '--check' ? ['--check'] : [])])
if (mode === '--test') {
  run([client, '--test'])
  run(['--test', 'tests/market.enterprise.test.mjs', 'tests/market.product.test.mjs'])
  run(['--import', pathToFileURL(tsx).href, '--test', 'tests/store.spec.ts', 'tests/ssh-skill-writer.test.mjs', 'tests/central-skills.spec.ts'])
}
