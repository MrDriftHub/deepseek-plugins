import { createHash } from 'node:crypto'
import { readdir, realpath, rmdir, unlink } from 'node:fs/promises'
import { join, posix } from 'node:path'
import { LocalFileSystem } from '@deepseek-ai/dsh-fs-local'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import { MAX_BYTES, extension, ownerOf, requireValue, types } from '../state.js'

// RC file services publish text only. A tagged envelope keeps binary
// documents reversible through fs, including after an upgrade to writeBytes.
const binaryPrefix = 'ui-rag:base64:v1:'
const storedLimit = binaryPrefix.length + 4 * Math.ceil(MAX_BYTES / 3)
export const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')

const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const validId = new RegExp('^' + uuid + '$')
const suffixes = Object.keys(types).join('|')
const referencePattern = new RegExp('^\\.rag/(' + uuid + ')/(' + uuid + ')\\.(' + suffixes + ')$')
const originalName = uuid + '\\.(?:' + suffixes + ')'
const managedName = new RegExp('^' + originalName + '$')
// fs-local publishes through this owner-only staging directory. A process exit
// between fsync and publication can leave the staging file without a document.
const stagingName = new RegExp('^\\.(' + originalName + ')\\.\\d+\\.' + uuid + '\\.tmpdir$')

function idPart(value) {
  requireValue(
    typeof value === 'string' && value.length === 36 && validId.test(value),
    409,
    '知识库文件标识无效',
  )
  return value
}
function basename(doc) {
  const ext = extension(doc.name)
  requireValue(Object.hasOwn(types, ext), 409, '知识库原件类型无效')
  return idPart(doc.id) + '.' + ext
}
export const fileReference = (doc) => '.rag/' + idPart(doc.libraryId) + '/' + basename(doc)
export function referenceId(path) {
  const match = typeof path === 'string' && referencePattern.exec(path)
  requireValue(match && match[0] === path, 400, '请输入检索结果中的知识库文件路径')
  return match[2]
}

export async function openOriginals(ctx, namespace) {
  // Canonicalize only the trusted deployment root (e.g. macOS /var).
  // Links inside the managed tree still fail the path checks below.
  const root = join(await realpath(dshHomePath()), 'ui-rag', idPart(namespace))
  const scope = ctx.isolate('fs')
  const fiber = scope.plugin(LocalFileSystem, { cwd: root })
  try {
    await fiber.await()
  } catch (e) {
    await fiber.dispose()
    throw e
  }
  const fs = scope.get('fs')
  const managed = originalFiles((doc, visibility, signal, work) => {
    const space =
      visibility === 'public' ? join(root, 'public') : join(root, 'accounts', idPart(ownerOf(doc)))
    return work(fs, join(space, '.rag', idPart(doc.libraryId)), join, signal)
  })
  // Early versions stored personal originals in the account's normal SSH home.
  const legacy = originalFiles(async (doc, visibility, signal, work) => {
    if (visibility === 'public') return work(fs, join(root, 'public'), join, signal)
    const service = ctx.get('platform.workspaceExecution.v1')
    requireValue(service?.version === 1, 503, '个人空间服务尚未就绪')
    const account = await service.openScope(doc.authorId, signal)
    try {
      return await work(
        account.context.get('fs'),
        posix.join(account.home, '知识库'),
        posix,
        account.connectionSignal ? AbortSignal.any([signal, account.connectionSignal]) : signal,
        account.home,
      )
    } finally {
      await account.dispose()
    }
  })
  return {
    ...managed, legacy, ...legacyMigration(managed, legacy),
    removeLibraryDirectories: (libraryId, signal) => removeLibraryDirectories(root, libraryId, signal),
    close: () => fiber.dispose(),
  }
}

// Only the central Host's managed tree has a directory per library. Workspace and
// legacy filesystem providers share directories across unrelated originals.
export async function removeLibraryDirectories(root, libraryId, signal) {
  idPart(libraryId)
  async function checked(path, operation) {
    signal.throwIfAborted()
    try {
      requireValue(await realpath(path) === path, 409, '知识库目录已变更')
      return await operation(path)
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
  }
  const removeFrom = space => checked(join(space, '.rag', libraryId), async directory => {
    const entries = await readdir(directory, { withFileTypes: true })
    for (const entry of entries) {
      const path = join(directory, entry.name)
      if (entry.isFile() && managedName.exec(entry.name)?.[0] === entry.name) {
        await checked(path, unlink)
        continue
      }
      const staging = stagingName.exec(entry.name)
      requireValue(entry.isDirectory() && staging?.[0] === entry.name, 409, '知识库目录中存在无法识别的文件')
      await checked(path, async stage => {
        for (const temp of await readdir(stage, { withFileTypes: true })) {
          requireValue(temp.isFile() && temp.name === staging[1] + '.tmp', 409, '知识库暂存目录已变更')
          await checked(join(stage, temp.name), unlink)
        }
        await rmdir(stage)
      })
    }
    await rmdir(directory)
  })
  await removeFrom(join(root, 'public'))
  const accounts = join(root, 'accounts')
  const entries = await checked(accounts, path => readdir(path, { withFileTypes: true }))
  for (const entry of entries || []) {
    if ((entry.isDirectory() || entry.isSymbolicLink()) && validId.test(entry.name) && entry.name.length === 36)
      await removeFrom(join(accounts, entry.name))
  }
}

export function legacyMigration(managed, legacy) {
  return {
    async adopt(doc, signal) {
      let found = false
      // A visibility change interrupted before its commit may have a copy in either space.
      for (const vis of new Set([doc.visibility, doc.target].filter(Boolean))) {
        const bytes = await legacy.readIfPresent(doc, vis, signal)
        if (bytes) {
          await managed.write(doc, vis, bytes, signal)
          await managed.read(doc, vis, signal)
          await legacy.removeVerified(doc, vis, signal)
          found = true
        } else if (await managed.readIfPresent(doc, vis, signal)) found = true
      }
      requireValue(found || doc.status === 'deleting', 409, '原件尚未迁移，请核对原存储')
    },
    async removeLegacy(doc, signal) {
      for (const vis of new Set([doc.visibility, doc.target].filter(Boolean)))
        await legacy.removeVerified(doc, vis, signal)
    },
  }
}
export function originalFiles(withSpace) {
  async function target(doc, visibility, signal, action) {
    return withSpace(doc, visibility, signal, async (fs, root, path, active, home) => {
      const resolvePath = typeof path === 'function' ? path : path.join
      const expected = resolvePath(root, basename(doc))
      const base = await fs.resolve(root, { signal: active })
      const file = await fs.resolve(expected, { signal: active })
      requireValue(
        fs.contains(base, file) && fs.processPath(file) === expected && fs.processPath(base) === root,
        409,
        '文件目录已变更',
      )
      if (home)
        requireValue(fs.contains(await fs.resolve(home, { signal: active }), base), 403, '个人空间路径无效')
      return action(fs, file, active, home ? { mode: 'workspace-write', workspaceRoot: home } : undefined)
    })
  }
  async function checkedBytes(fs, file, active, doc) {
    let bytes = Buffer.from(await fs.readBytes(file, active, storedLimit))
    if (bytes.length !== doc.size && bytes.subarray(0, binaryPrefix.length).toString() === binaryPrefix)
      bytes = Buffer.from(bytes.toString('ascii', binaryPrefix.length), 'base64')
    requireValue(bytes.length <= MAX_BYTES && digest(bytes) === doc.digest, 409, '原文件已在存储端修改，请核对原件')
    return bytes
  }
  async function read(doc, visibility, signal) {
    return target(doc, visibility, signal, (fs, file, active) => checkedBytes(fs, file, active, doc))
  }
  async function remove(doc, visibility, signal, verify) {
    return target(doc, visibility, signal, async (fs, file, active, policy) => {
      const stat = await fs.stat(file, active)
      if (!stat) return
      if (verify) await checkedBytes(fs, file, active, doc)
      await fs.deleteFile(file, { version: stat.version }, active, policy)
    })
  }
  return {
    read,
    readIfPresent(doc, visibility, signal) {
      return target(doc, visibility, signal, async (fs, file, active) =>
        (await fs.stat(file, active)) ? checkedBytes(fs, file, active, doc) : undefined,
      )
    },
    async write(doc, visibility, bytes, signal) {
      requireValue(digest(bytes) === doc.digest, 409, '原文件校验失败')
      await target(doc, visibility, signal, async (fs, file, active, policy) => {
        if (await fs.stat(file, active)) {
          await checkedBytes(fs, file, active, doc)
          return
        }
        const intent = { kind: 'createIfAbsent' }
        if (fs.writeBytes) await fs.writeBytes(file, bytes, intent, active, policy)
        else {
          const raw = Buffer.from(bytes)
          const text = raw.toString('utf8')
          const value = Buffer.from(text).equals(raw) ? text : binaryPrefix + raw.toString('base64')
          await fs.writeText(file, value, intent, active, policy)
        }
      })
    },
    remove(doc, visibility, signal) {
      return remove(doc, visibility, signal, false)
    },
    removeVerified(doc, visibility, signal) {
      return remove(doc, visibility, signal, true)
    },
    async move(doc, from, to, signal) {
      // Retried after a crash between source removal and publishing the new ACL.
      const bytes = await this.readIfPresent(doc, from, signal)
      if (bytes) await this.write(doc, to, bytes, signal)
      await read(doc, to, signal)
      if (bytes) await this.removeVerified(doc, from, signal)
    },
  }
}
