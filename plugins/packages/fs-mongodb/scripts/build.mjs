/**
 * Build this MongoDB storage provider with the workspace toolchain.
 *
 * Compiles the package, bundles the pinned MongoDB driver beside the output
 * (the rc.3 Desktop resolver cannot follow tr46's bare `punycode/`), records
 * its licenses, and substitutes the provider-selection expression into the
 * bundled Cordis patch. Configuration comes from the patch/environment.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve, sep } from 'node:path'

const root = process.cwd()
const checkOnly = process.argv.includes('--check')
const pluginsRequire = createRequire(join(root, '../../package.json'))
const localRequire = createRequire(join(root, 'package.json'))
const tsc = pluginsRequire.resolve('typescript/bin/tsc')
if (!checkOnly) rmSync(join(root, 'lib'), { recursive: true, force: true })
const child = spawnSync(process.execPath, [tsc, '-p', 'tsconfig.json', ...(checkOnly ? ['--noEmit'] : [])], { cwd: root, stdio: 'inherit', windowsHide: true })
if (child.error) throw child.error
if (child.status !== 0) process.exit(child.status ?? 1)
if (checkOnly) process.exit(0)

const output = join(root, 'lib')
const driver = join(output, 'mongodb-driver.js')
const dependency = dirname(localRequire.resolve('mongodb/package.json'))
const driverManifest = JSON.parse(readFileSync(join(dependency, 'package.json'), 'utf8'))
const { buildSync } = pluginsRequire('esbuild')
const { metafile } = buildSync({
  absWorkingDir: root,
  stdin: { contents: 'export { GridFSBucket, MongoClient, MongoServerError, ObjectId, ReadConcern } from "mongodb"', resolveDir: dependency },
  alias: { mongodb: resolve(dependency, driverManifest.main) },
  external: Object.keys(driverManifest.peerDependencies ?? {}),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  metafile: true,
  legalComments: 'eof',
  outfile: driver,
})
const packages = new Map()
for (const input of Object.keys(metafile.inputs)) {
  if (input === '<stdin>') continue
  let directory = dirname(resolve(root, input))
  while (directory !== dirname(directory)) {
    const filename = join(directory, 'package.json')
    const packageManifest = existsSync(filename) ? JSON.parse(readFileSync(filename, 'utf8')) : undefined
    if (packageManifest?.name) { packages.set(packageManifest.name, [packageManifest.version, directory]); break }
    directory = dirname(directory)
  }
}
const licenses = [...packages].sort(([a], [b]) => a.localeCompare(b)).map(([name, [version, directory]]) => {
  const notices = readdirSync(directory, { withFileTypes: true })
    .filter(file => file.isFile() && /^(?:licen[cs]e|notice|copying)(?:[.-].*)?$/i.test(file.name))
    .map(file => readFileSync(join(directory, file.name), 'utf8'))
  if (!notices.length) throw new Error(`Missing license for bundled dependency ${name}`)
  return [`${name}@${version}`, ...notices].join('\n\n')
})
writeFileSync(join(output, 'mongodb-driver.LICENSE.txt'), licenses.join('\n\n-----\n\n'))

// Point emitted bare `mongodb` imports at the bundled driver beside lib/.
const stack = [output]
while (stack.length) {
  const directory = stack.pop()
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = join(directory, entry.name)
    if (entry.isDirectory()) { stack.push(full); continue }
    if (!entry.name.endsWith('.js')) continue
    const code = readFileSync(full, 'utf8')
    if (!/\bfrom\s+["']mongodb["']/.test(code)) continue
    let specifier = relative(dirname(full), driver).split(sep).join('/')
    if (!specifier.startsWith('.')) specifier = './' + specifier
    writeFileSync(full, code.replace(/(\bfrom\s+)(["'])mongodb\2/g, (_, prefix, quote) => prefix + quote + specifier + quote))
  }
}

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
const selection = `(${selectBackend.toString()})("DSH_FILES_BACKEND",${JSON.stringify({ postgres: 'DSH_FILES_POSTGRES_URL', mongodb: 'DSH_FILES_MONGODB_URL', s3: 'DSH_FILES_S3_BUCKET' })})`
const patch = template.replaceAll('__DSH_BACKEND__', () => JSON.stringify(selection).slice(1, -1))
mkdirSync(output, { recursive: true })
writeFileSync(join(output, 'cordis.patch.yml'), patch)
console.log(`Built ${manifest.name}.`)
