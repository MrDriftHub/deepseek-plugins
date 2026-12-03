/**
 * Build this storage provider with the workspace toolchain.
 *
 * Compiles the package's own TypeScript and substitutes the provider-selection
 * expression into the bundled Cordis patch. Configuration itself comes from the
 * patch/environment; no configuration SDK is compiled or embedded.
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const root = process.cwd()
const checkOnly = process.argv.includes('--check')
const require = createRequire(join(root, '../../package.json'))
const tsc = require.resolve('typescript/bin/tsc')
if (!checkOnly) rmSync(join(root, 'lib'), { recursive: true, force: true })
const child = spawnSync(process.execPath, [tsc, '-p', 'tsconfig.json', ...(checkOnly ? ['--noEmit'] : [])], { cwd: root, stdio: 'inherit', windowsHide: true })
if (child.error) throw child.error
if (child.status !== 0) process.exit(child.status ?? 1)
if (checkOnly) process.exit(0)

function selectBackend(selector, connectionVariables) {
  const explicit = process.env[selector]?.trim().toLowerCase()
  if (explicit) {
    if (explicit === 'local' || Object.hasOwn(connectionVariables, explicit)) return explicit
    throw new Error(`Invalid ${selector}. Use local or one of: ${Object.keys(connectionVariables).join(', ')}.`)
  }
  const configured = Object.keys(connectionVariables).filter(backend => process.env[connectionVariables[backend]]?.trim())
  if (configured.length > 1) throw new Error(`Set ${selector} to select one of the configured providers: ${configured.join(', ')}.`)
  return configured[0] ?? 'local'
}

const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const template = readFileSync(join(root, 'cordis.patch.yml'), 'utf8')
if (!template.includes('__DSH_BACKEND__')) throw new Error(`${manifest.name} is missing its provider selector.`)
const selector = 'DSH_FILES_BACKEND'
const connectionVariables = {
  postgres: 'DSH_FILES_POSTGRES_URL',
  mongodb: 'DSH_FILES_MONGODB_URL',
  s3: 'DSH_FILES_S3_BUCKET',
}
const selection = `(${selectBackend.toString()})(${JSON.stringify(selector)},${JSON.stringify(connectionVariables)})`
const patch = template.replaceAll('__DSH_BACKEND__', () => JSON.stringify(selection).slice(1, -1))
mkdirSync(join(root, 'lib'), { recursive: true })
writeFileSync(join(root, 'lib/cordis.patch.yml'), patch)
console.log(`Built ${manifest.name}.`)
