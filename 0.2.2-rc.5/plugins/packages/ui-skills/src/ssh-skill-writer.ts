import { posix } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-subprocess'
import type {} from '@deepseek-ai/dsh-fs'
import type { ArchiveFile } from './archive.js'
import type { InstallationRecord } from './store.js'
import { MarketError } from './contract.js'

export const workspaceExecutionKey = 'platform.workspaceExecution.v1'
export const workspaceOwnershipKey = 'platform.workspaceOwnership.v1'
const activeDirectory = 'skills'
const disabledDirectory = 'skill-marketplace-disabled'

export interface WorkspaceOwnership {
  readonly version: 1
  workspace(accountId: string, projectId?: string): { readonly workspaceId: string; readonly title: string; readonly path: string } | undefined
  accountAtWorkspace(path: string): string | undefined
}

export interface WorkspaceExecution {
  readonly version: 1
  openScope(accountId: string, signal?: AbortSignal): Promise<{
    readonly context: Pick<Context, 'get'>
    readonly home: string
    dispose(): Promise<void>
  }>
}

/** The execution machine receives only validated files and a target derived from its account scope. */
const program = String.raw`
const { constants } = require('node:fs')
const { lstat, mkdir, mkdtemp, open, readdir, realpath, rename, rm, writeFile } = require('node:fs/promises')
const { dirname, isAbsolute, join, relative, sep } = require('node:path')
const [home, parent, name, action = 'install'] = process.argv.slice(1)
const fail = code => { throw Object.assign(new Error(code), { status: code }) }
const stat = path => lstat(path).catch(error => { if (error.code !== 'ENOENT') throw error })
const disabled = join(dirname(parent), '${disabledDirectory}')
const uninstalling = join(dirname(parent), 'skill-marketplace-uninstalling')
const uid = process.getuid?.()
const owned = entry => uid === undefined || entry.uid === uid
const inside = (base, path) => {
  const tail = relative(base, path)
  if (tail === '..' || tail.startsWith('..' + sep) || isAbsolute(tail)) fail(21)
  return tail
}
async function directory(base, path, create) {
  let current = base
  const root = await stat(base)
  if (!root?.isDirectory() || !owned(root) || await realpath(base) !== base) fail(21)
  const tail = inside(base, path)
  for (const part of tail === '' ? [] : tail.split(sep)) {
    current = join(current, part)
    let entry = await stat(current)
    if (!entry) {
      if (!create) return false
      await mkdir(current, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error })
      entry = await stat(current)
    }
    if (!entry?.isDirectory() || !owned(entry)) fail(21)
  }
  if (await realpath(path) !== path) fail(21)
  return true
}

async function verifyExisting(destination, files, { allowMissing = false, allowEditedResources = false } = {}) {
  const known = new Map(files.map(file => [file.path, Buffer.from(file.bytes, 'base64')]))
  async function walk(path, prefix) {
    const folder = await stat(path)
    if (!folder?.isDirectory() || !owned(folder) || await realpath(path) !== path) fail(22)
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const key = prefix + entry.name, absolute = join(path, entry.name)
      if (entry.isDirectory() && files.some(file => file.path.startsWith(key + '/'))) {
        await walk(absolute, key + '/')
        continue
      }
      const expected = known.get(key)
      const original = await stat(absolute)
      const verifyBytes = !allowEditedResources || key === 'SKILL.md'
      if (!entry.isFile() || !expected || !original?.isFile() || !owned(original)
          || original.nlink !== 1 || (verifyBytes && original.size !== expected.length)
          || await realpath(absolute) !== absolute) fail(22)
      if (verifyBytes) {
        const handle = await open(absolute, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
        try {
          const opened = await handle.stat()
          if (opened.dev !== original.dev || opened.ino !== original.ino || !(await handle.readFile()).equals(expected)) fail(22)
        } finally { await handle.close() }
      }
      known.delete(key)
    }
  }
  await walk(destination, '')
  if (!allowMissing && (known.has('SKILL.md') || (!allowEditedResources && known.size > 0))) fail(22)
}
async function installed(destination, markdown, files) {
  if (await stat(markdown)) fail(22)
  const existing = await stat(destination)
  if (!existing) return false
  if (!existing.isDirectory()) fail(22)
  await verifyExisting(destination, files)
  return true
}
async function location(folder) {
  if (!await directory(home, folder, false)) return
  const path = join(folder, name)
  if (await stat(path)) return path
}

async function install(files) {
  if (await location(disabled) || await location(uninstalling)) fail(22)
  await directory(home, parent, true)
  const destination = join(parent, name), markdown = join(parent, name + '.md')
  if (await installed(destination, markdown, files)) return
  const staging = await mkdtemp(join(dirname(parent), '.skill-market-'))
  try {
    for (const file of files) {
      const path = join(staging, file.path)
      inside(staging, path)
      await mkdir(dirname(path), { recursive: true, mode: 0o700 })
      await writeFile(path, Buffer.from(file.bytes, 'base64'), { mode: file.mode, flag: 'wx' })
    }
    await directory(home, parent, false)
    if (await installed(destination, markdown, files)) return
    try { await rename(staging, destination) }
    catch (error) {
      if ((error.code === 'EEXIST' || error.code === 'ENOTEMPTY' || error.code === 'EPERM') && await installed(destination, markdown, files)) return
      throw error
    }
  } finally { await rm(staging, { recursive: true, force: true }) }
}

async function change(files) {
  const active = await location(parent)
  const inactive = await location(disabled)
  const pendingRemoval = await location(uninstalling)
  const existing = active ?? inactive
  if (active && inactive || pendingRemoval && existing) fail(22)

  if (action === 'uninstall') {
    if (pendingRemoval) {
      // An earlier run may have removed only part of the retired tree.
      await verifyExisting(pendingRemoval, files, { allowMissing: true, allowEditedResources: true })
      await rm(pendingRemoval, { recursive: true, force: true })
    } else if (existing) {
      await directory(home, uninstalling, true)
      // SKILL.md identifies the managed copy. Its packaged resources can have local edits.
      await verifyExisting(existing, files, { allowEditedResources: true })
      const retired = join(uninstalling, name)
      await rename(existing, retired)
      await rm(retired, { recursive: true, force: true })
    }
    return
  }

  if (pendingRemoval) fail(22)
  if (!existing) fail(23)
  const destination = action === 'enable' ? parent : disabled
  await directory(home, destination, true)
  if (action === 'enable' && await stat(join(parent, name + '.md'))) fail(22)
  await verifyExisting(existing, files)
  if ((action === 'enable' && !active) || (action === 'disable' && !inactive)) {
    await rename(existing, join(destination, name))
  }
}

async function run() {
  if (!name || name.length > 128 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)
      || parent !== join(home, '.dsh', '${activeDirectory}') || !['install', 'enable', 'disable', 'uninstall'].includes(action)) fail(21)
  let payload = ''
  for await (const chunk of process.stdin.setEncoding('utf8')) payload += chunk
  const files = JSON.parse(payload)
  if (action === 'install') await install(files)
  else await change(files)
}
run().catch(error => { process.exitCode = error.status ?? 1 })
`

export function validLinuxPath(path: string): boolean {
  return posix.isAbsolute(path) && path === posix.normalize(path) && !/[\\\x00-\x1f]/u.test(path)
}

export function relativeTo(home: string, path: string): string {
  if (!validLinuxPath(home) || !validLinuxPath(path)) throw new MarketError('INVALID_PROJECT')
  const relative = posix.relative(home, path)
  if (relative === '..' || relative.startsWith('../') || posix.isAbsolute(relative)) throw new MarketError('INVALID_PROJECT')
  return relative
}

export function relativeSkillDirectory(name: string, enabled: boolean, projectDirectory = ''): string {
  if (projectDirectory && (posix.isAbsolute(projectDirectory) || projectDirectory.split('/').some(part =>
    !part || part === '.' || part === '..' || /[\\\x00-\x1f]/u.test(part)))) throw new MarketError('INVALID_PROJECT')
  return posix.join(projectDirectory, '.dsh', enabled ? activeDirectory : disabledDirectory, name)
}

export function installedSkillDirectory(home: string, name: string, enabled: boolean): string {
  if (!validLinuxPath(home)) throw new MarketError('WORKSPACE_NOT_READY', 503)
  if (name.length > 128 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(name)) throw new MarketError('INVALID_SKILL')
  return posix.join(home, relativeSkillDirectory(name, enabled))
}

/** Resolve an installation under its current account home and verify its managed location. */
export function receiptDirectory(home: string, row: InstallationRecord): string {
  const project = row.scope === 'project' ? row.directory : ''
  if (project === undefined || !validLinuxPath(home)) throw new MarketError('INVALID_PROJECT')
  const relative = relativeSkillDirectory(row.name, row.enabled, project)
  const expected = installedSkillDirectory(posix.join(home, project), row.name, row.enabled)
  if (relativeTo(home, expected) !== relative) throw new MarketError('INVALID_PROJECT')
  if (row.relativePath !== undefined && row.relativePath !== relative) throw new MarketError('INSTALLATION_CONFLICT', 409)
  return posix.join(home, row.relativePath ?? relative)
}

export async function writeSkill(
  execution: Awaited<ReturnType<WorkspaceExecution['openScope']>>,
  command: string, name: string, files: readonly ArchiveFile[], signal: AbortSignal,
): Promise<void> {
  await updateSkillFiles(execution, command, name, files, signal)
}

export async function changeInstalledSkill(
  execution: Awaited<ReturnType<WorkspaceExecution['openScope']>>,
  command: string, action: 'enable' | 'disable' | 'uninstall', name: string, files: readonly ArchiveFile[], signal: AbortSignal,
): Promise<void> {
  await updateSkillFiles(execution, command, name, files, signal, action)
}

async function updateSkillFiles(
  execution: Awaited<ReturnType<WorkspaceExecution['openScope']>>,
  command: string, name: string, files: readonly ArchiveFile[], signal: AbortSignal, action?: 'enable' | 'disable' | 'uninstall',
): Promise<void> {
  const home = execution.home
  const parent = posix.dirname(installedSkillDirectory(home, name, true))
  const subprocess = execution.context.get('subprocess')
  if (!subprocess) throw new MarketError('MARKET_UNAVAILABLE', 503)
  const executable = await subprocess.resolveExecutable(command, undefined, signal)
  const data = JSON.stringify(files.map(file => ({ path: file.path, mode: file.mode, bytes: Buffer.from(file.bytes).toString('base64') })))
  const result = await subprocess.spawn({
    argv: [executable, '-e', program, '--', home, parent, name, ...(action === undefined ? [] : [action])], cwd: home, signal, graceMs: 1000,
    stdio: { stdin: { data }, stdout: { maxBytes: 1024 }, stderr: { maxBytes: 1024 } },
  }).done
  signal.throwIfAborted()
  if (result.exitCode === 22) throw new MarketError(action === undefined ? 'INSTALL_CONFLICT' : 'INSTALLATION_CONFLICT', 409)
  if (result.exitCode === 23) throw new MarketError('INSTALLATION_MISSING', 409)
  if (result.exitCode !== 0) throw new MarketError('MARKET_UNAVAILABLE', 503)
}
