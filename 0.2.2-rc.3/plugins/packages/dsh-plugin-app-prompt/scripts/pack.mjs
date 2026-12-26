/**
 * Write the plugin archive with Node alone: no npm/pnpm binary, no workspace
 * script, no external checkout. The package manifest's `files` list decides the
 * payload, and the archive keeps npm's `package/` root so both installers and
 * the workspace checks read it unchanged.
 */
import { spawnSync } from 'node:child_process'
import { readFile, readdir, stat } from 'node:fs/promises'
import { mkdir, writeFile } from 'node:fs/promises'
import { isAbsolute, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

const root = fileURLToPath(new URL('../', import.meta.url))
const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const destination = await resolveDestination()

/** Read the `--destination` flag, defaulting to the workspace cache. */
async function resolveDestination() {
  const index = process.argv.indexOf('--destination')
  const target = index === -1 ? join(root, '../../.cache/packages') : process.argv[index + 1]
  const resolved = isAbsolute(target) ? target : fileURLToPath(new URL(target, import.meta.url))
  await mkdir(resolved, { recursive: true })
  return resolved
}

/** Whether one path belongs to the published payload. */
function included(relativePath) {
  if (relativePath === 'package.json') return true
  return (manifest.files ?? []).some(entry => relativePath === entry || relativePath.startsWith(`${entry}/`))
}

/** Collect every published file with its archive-relative path. */
async function collect(directory = root, prefix = '') {
  const files = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.cache') continue
    const absolute = join(directory, entry.name)
    const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`
    if (entry.isDirectory()) {
      files.push(...await collect(absolute, path))
      continue
    }
    if (!included(path)) continue
    files.push({ path, absolute })
  }
  return files
}

/** Encode one number as zero-padded octal with a trailing NUL. */
function octal(value, length) {
  return `${value.toString(8).padStart(length - 1, '0')}\0`
}

/** Build one 512-byte ustar header. */
function header(name, size, mtimeMs) {
  const block = Buffer.alloc(512)
  block.write(name, 0, 100, 'utf8')
  block.write(octal(0o644, 8), 100, 8, 'ascii')
  block.write(octal(0, 8), 108, 8, 'ascii')
  block.write(octal(0, 8), 116, 8, 'ascii')
  block.write(octal(size, 12), 124, 12, 'ascii')
  block.write(octal(Math.floor(mtimeMs / 1000), 12), 136, 12, 'ascii')
  block.fill(0x20, 148, 156)
  block.write('0', 156, 1, 'ascii')
  block.write('ustar\0', 257, 6, 'ascii')
  block.write('00', 263, 2, 'ascii')
  let sum = 0
  for (const byte of block) sum += byte
  block.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii')
  return block
}

/** Pad one entry to the next 512-byte boundary. */
function pad(buffer) {
  const remainder = buffer.length % 512
  return remainder === 0 ? buffer : Buffer.concat([buffer, Buffer.alloc(512 - remainder)])
}

/** Assemble the complete tar archive. */
async function archive() {
  const chunks = []
  const files = (await collect()).sort((one, two) => (one.path < two.path ? -1 : one.path > two.path ? 1 : 0))
  for (const file of files) {
    const bytes = await readFile(file.absolute)
    const info = await stat(file.absolute)
    chunks.push(header(`package/${file.path.split(sep).join('/')}`, bytes.length, info.mtimeMs))
    chunks.push(pad(bytes))
  }
  chunks.push(Buffer.alloc(1024))
  return Buffer.concat(chunks)
}

const built = spawnSync(process.execPath, [join(root, 'scripts/build.mjs')], { cwd: root, stdio: 'inherit', windowsHide: true })
if (built.error) throw built.error
if (built.status !== 0) process.exit(built.status ?? 1)

const name = `${manifest.name}-${manifest.version}.tgz`
await writeFile(join(destination, name), gzipSync(await archive(), { level: 9 }))
console.log(name)
