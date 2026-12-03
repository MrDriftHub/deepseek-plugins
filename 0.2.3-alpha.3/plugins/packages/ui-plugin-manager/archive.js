import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { link, lstat, mkdir, mkdtemp, readFile, realpath, rmdir, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { createGunzip } from 'node:zlib'

const exec = promisify(execFile)
export const maxArchiveBytes = 64 * 1024 * 1024
const maxExpandedBytes = 512 * 1024 * 1024
const maxArchiveEntries = 100_000
const maxMetadataBytes = 16 * 1024 * 1024
const manifestPath = 'package/package.json'
const managerBundle = 'dsh-plugin-ui-plugin-manager'
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const packageName = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/
const packageVersion = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?(?:\+[a-zA-Z0-9.-]+)?$/

export class ArchiveError extends Error {
  constructor(code, message, options) {
    super(message, options)
    this.code = code
  }
}

function archiveInvalid(cause) {
  return new ArchiveError('not-bundle', '请选择有效的 DSH 插件构建包。', { cause })
}

function validEntry(value) {
  return value.startsWith('package/') && !/[\\:\p{Cc}]/u.test(value)
    && value.replace(/\/$/u, '').split('/').every(part => part && !/[. ]$/u.test(part))
}

/** Inspect standard npm archives without extracting to the server filesystem. */
async function manifestOf(path, signal) {
  let expanded = 0
  try {
    await pipeline(createReadStream(path), createGunzip(), new Writable({
      write(chunk, _encoding, done) {
        expanded += chunk.length
        done(expanded > maxExpandedBytes ? archiveInvalid() : undefined)
      },
    }), { signal })
    const options = { maxBuffer: maxMetadataBytes, signal, windowsHide: true, timeout: 20_000 }
    const results = await Promise.all([
      exec('tar', ['-tzf', path], options), exec('tar', ['-tvzf', path], options),
    ])
    const [names, modes] = results.map(({ stdout }) => stdout.split(/\r?\n/u).filter(Boolean))
    if (names.length !== modes.length || names.length > maxArchiveEntries) throw archiveInvalid()
    const seen = new Set()
    for (const [index, name] of names.entries()) {
      const key = name.replace(/\/$/u, '').toLowerCase()
      if (!validEntry(name) || !/^[-d]/u.test(modes[index].trim()) || seen.has(key)) throw archiveInvalid()
      seen.add(key)
    }
    if (!names.includes(manifestPath)) throw archiveInvalid()
    const { stdout } = await exec('tar', ['-xOf', path, '--', manifestPath], options)
    const manifest = JSON.parse(stdout)
    if (typeof manifest?.name !== 'string' || manifest.name.length > 214 || !packageName.test(manifest.name)
      || typeof manifest.version !== 'string' || !packageVersion.test(manifest.version)
      || !manifest.dsh?.bundle || typeof manifest.dsh.bundle !== 'object') throw archiveInvalid()
    return manifest
  } catch (error) {
    signal.throwIfAborted()
    throw archiveInvalid(error)
  }
}

/** A profile-owned content-addressed source is required after restart and for rollback. */
export async function stageArchive(profileDirectory, bytes, signal, checkCompatibility) {
  if (bytes.length === 0 || bytes.length > maxArchiveBytes) throw archiveInvalid()
  const profile = await realpath(profileDirectory)
  const root = join(profile, '.platform-plugin-archives')
  await mkdir(root, { recursive: true, mode: 0o700 })
  if (await realpath(root) !== root) throw archiveInvalid()
  const scratch = await mkdtemp(join(root, 'upload-'))
  const staged = join(scratch, 'bundle.tgz')
  try {
    await writeFile(staged, bytes, { flag: 'wx', mode: 0o600, signal })
    const manifest = await manifestOf(staged, signal)
    checkCompatibility(manifest)
    const path = join(root, sha256(bytes) + '.tgz')
    signal.throwIfAborted()
    try { await link(staged, path) }
    catch (error) {
      if (error?.code !== 'EEXIST') throw error
      const current = await lstat(path)
      if (!current.isFile() || current.size !== bytes.length || !bytes.equals(await readFile(path, { signal }))) {
        throw new ArchiveError('operation-error', '中央插件归档校验失败。')
      }
    }
    return { root, path, name: manifest.name, version: manifest.version }
  } finally {
    await unlink(staged).catch(error => { if (error?.code !== 'ENOENT') throw error })
    await rmdir(scratch)
  }
}

function failure(target, code, diagnostic, result) {
  return { ...result, target, changed: result?.changed ?? false,
    stage: result?.stage ?? 'install', application: 'failed', error: { code, diagnostic } }
}

async function listed(manager, name) {
  return (await manager.listBundles()).find(bundle => bundle.name === name)
}

function observed(bundle, version, enabled) {
  return bundle?.installed === true && bundle.version === version && bundle.enabled === enabled && bundle.error === undefined
}

async function rollbackSource(previous, archiveRoot) {
  const source = previous.source
  if (typeof previous.version !== 'string' || typeof source !== 'string') return
  if (source.startsWith(previous.name + '@')) return previous.name + '@' + previous.version
  const path = source.replace(/^(?:file|link):/u, '')
  if (isAbsolute(path)) {
    const info = await stat(path).catch(() => undefined)
    if (info === undefined) return
    if (dirname(path) === archiveRoot) {
      const digest = /^([a-f0-9]{64})\.tgz$/u.exec(basename(path))?.[1]
      if (digest === undefined || !info.isFile() || info.size > maxArchiveBytes
        || await realpath(path) !== path || sha256(await readFile(path)) !== digest) return
    }
  }
  return source
}

async function restore(manager, archive, previous, source) {
  const installed = await listed(manager, archive.name)
  if (previous !== undefined && installed?.source === previous.source && observed(installed, previous.version, previous.enabled)) return true

  if (previous !== undefined && installed?.installed && installed.version === previous.version && installed.source === previous.source) {
    const enabled = await manager.setBundleEnabled(archive.name, previous.enabled)
    return enabled.application === 'applied' && observed(await listed(manager, archive.name), previous.version, previous.enabled)
  }
  if (installed?.installed) {
    const removed = await manager.removeBundle(archive.name)
    if (removed.application !== 'applied') return false
  }
  if (previous === undefined) return (await listed(manager, archive.name))?.installed !== true
  const restored = await manager.installBundle(source, { enabled: previous.enabled, saveExact: true,
    expected: { name: archive.name, version: previous.version } })
  return restored.application === 'applied' && observed(await listed(manager, archive.name), previous.version, previous.enabled)
}

/** Apply through native PluginManager while the caller holds the central mutation queue. */
export async function installArchive(manager, archive, authorize) {
  const { name, version, path } = archive
  const before = await listed(manager, name)
  const previous = before?.installed ? before : undefined
  if (name === managerBundle || (before !== undefined && !before.removable && before.availability === 'installation')
    || (previous !== undefined && !previous.removable)) {
    return failure(name, 'not-removable', '此插件由当前管理服务或 DSH 安装提供。')
  }
  const enabled = previous?.enabled ?? true
  const spec = 'file:' + path
  authorize()
  if (observed(previous, version, enabled) && previous.source === spec) {
    return { target: name, bundle: name, version, enabled, changed: false, stage: 'enable', application: 'applied' }
  }
  if (previous !== undefined) {
    const installedPath = join(dirname(archive.root), 'node_modules', name)
    // rc.3's native HMR can report success while reusing the old module URL in a linked pnpm profile.
    if (await realpath(installedPath).catch(() => undefined) !== installedPath) {
      return failure(name, 'operation-error', '该插件不在官方 Profile 的平铺安装目录，无法确认版本热替换。')
    }
  }
  const source = previous === undefined ? undefined : await rollbackSource(previous, archive.root)
  if (previous !== undefined && source === undefined) return failure(name, 'operation-error', '当前插件的安装来源不可用，无法恢复原版本。')
  authorize()

  let result
  try {
    if (previous !== undefined) {
      result = await manager.removeBundle(name)
      if (result.application !== 'applied') throw new Error('remove-failed')
    }
    authorize()
    result = await manager.installBundle(spec, { enabled, saveExact: true, expected: { name, version } })
    authorize()
    const active = await listed(manager, name)
    if (result.application === 'applied' && active?.source === spec && observed(active, version, enabled)) return result
  } catch {
    // Once native removal begins, recovery belongs to the central service even if the request ends.
  }
  const restored = await restore(manager, archive, previous, source).catch(() => false)
  const diagnostic = restored && previous !== undefined
    ? '插件应用失败，已恢复之前的版本。'
    : restored ? '插件应用失败，已清除未生效的安装。' : '插件应用失败，自动恢复未完成。'
  return { ...failure(name, 'operation-error', diagnostic, result), recovery: restored ? 'restored' : 'failed' }
}
