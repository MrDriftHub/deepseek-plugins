// Install the CLI's production dependency tree outside the source workspace.
// Point npm at locally packed family members even when reached via a peer or an
// optional edge. Only packages reachable from the CLI enter the runtime image.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const [destination, ...directories] = process.argv.slice(2)
const packages = new Map()
for (const directory of directories) {
  const filenames = readdirSync(directory).filter(name => name.endsWith('.tgz'))
  if (!filenames.length) throw new Error(`No release tarballs in ${directory}`)
  for (const filename of filenames) {
    const path = resolve(directory, filename)
    const { name, version } = JSON.parse(execFileSync('tar', ['-xOzf', path, 'package/package.json'], { encoding: 'utf8' }))
    if (!name || !version || packages.has(name)) throw new Error(`Missing or duplicate package identity in ${filename}`)
    packages.set(name, { path, version })
  }
}

const cli = '@deepseek-ai/dsh'
const native = '@deepseek-ai/node-addon-system'
const platform = `${native}-${process.platform}-${process.arch}`
const required = [cli, '@deepseek-ai/cordis', native, platform]
for (const name of required) {
  if (!packages.has(name)) throw new Error(`Missing release payload for ${name}`)
}
const overrides = Object.fromEntries([...packages].map(([name, packed]) => [name, `file:${packed.path}`]))
mkdirSync(destination, { recursive: true })
writeFileSync(join(destination, 'package.json'), JSON.stringify({
  name: 'dsh-runtime',
  private: true,
  dependencies: { [cli]: overrides[cli] },
  overrides,
}))
execFileSync('npm', ['install', '--omit=dev', '--include=optional', '--no-audit', '--no-fund'], {
  cwd: destination,
  stdio: 'inherit',
})

// npm records the selected origin and SHA-512 for each physical install path,
// including nested copies. Compare those with the actual tarballs before copying.
const lock = JSON.parse(readFileSync(join(destination, 'package-lock.json'), 'utf8'))
const verified = new Map()
for (const [location, entry] of Object.entries(lock.packages)) {
  if (!location) continue
  const manifest = join(destination, location, 'package.json')
  if (!existsSync(manifest)) continue // npm also records optional packages for other platforms.
  const { name, version } = JSON.parse(readFileSync(manifest, 'utf8'))
  const packed = packages.get(name)
  if (!packed) {
    if (/^@deepseek-ai\/(?:dsh(?:$|-)|node-addon-system(?:$|-))/.test(name)) {
      throw new Error(`No local release payload for installed package ${name}`)
    }
    continue
  }
  const integrity = 'sha512-' + createHash('sha512').update(readFileSync(packed.path)).digest('base64')
  if (!entry.resolved?.startsWith('file:') || resolve(destination, entry.resolved.slice(5)) !== packed.path
    || version !== packed.version || entry.integrity !== integrity) {
    throw new Error(`Release payload mismatch for ${name} at ${location}`)
  }
  verified.set(name, { name, version, integrity })
}
for (const name of required) {
  if (!verified.has(name)) throw new Error(`Required package ${name} missing from the production install`)
}
writeFileSync(join(destination, 'source-packages.json'),
  JSON.stringify([...verified.values()].sort((a, b) => a.name.localeCompare(b.name)), null, 2) + '\n')
unlinkSync(join(destination, 'node_modules', '.package-lock.json'))
console.log(`Verified local release tarballs for ${verified.size} installed packages`)
