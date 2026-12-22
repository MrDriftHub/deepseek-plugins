import { posix } from 'node:path'
import { accountFiles } from './account-files.js'
import { legacyMigration, originalFiles, originalPath } from './originals.js'
import { ownerOf, requireValue } from '../contracts/state.js'

// Storage selection must not change with the connection or plugin startup order.
export async function connectOriginals(ctx, old, repo) {
  const config = repo.settings.get()
  const docs = Array.from(repo.docs.entries(), ([, doc]) => doc)
  const accountStorage = config.originalStorage === 'ssh' || docs.some(doc => doc.storage === 'ssh') ||
    (!config.originalStorage && !docs.length)
  const storage = accountStorage ? 'ssh' : 'managed'
  if (storage !== config.originalStorage) await repo.settings.set({ ...config, originalStorage: storage })
  return accountStorage ? accountOriginals(ctx, old) : { ...old, storage }
}

export function accountOriginals(ctx, old) {
  async function scoped(doc, visibility, signal, work) {
    signal.throwIfAborted()
    const shared = visibility === 'public'
    requireValue(shared || visibility === 'private', 409, '知识库文件范围无效')
    const run = async scope => {
      const { fs, signal: active } = scope
      if (!shared && doc.sshHome) requireValue(doc.sshHome === scope.home, 409, '个人目录已变更')
      const directory = shared ? scope.root : posix.join(scope.home, '.rag')
      const target = await fs.resolve(directory, { signal: active })
      requireValue(fs.processPath(target) === directory, 409, '知识库目录已变更')
      return work(fs, directory, active, scope)
    }
    if (shared) return accountFiles(ctx, 'withSharedFiles').withSharedFiles(signal, run)
    return accountFiles(ctx).withFiles(ownerOf(doc), signal, run)
  }

  function forScope(fs, directory, active) {
    return originalFiles((doc, visibility, signal, work) => {
      return work(fs, posix.dirname(posix.join(directory, originalPath(doc))), posix, active, directory)
    })
  }

  const managed = {
    async prepare(doc, visibility, signal) {
      if (visibility !== 'private' || doc.sshHome) return doc
      const homes = ctx.get('platform.workspaceOwnership')
      if (typeof homes?.ensureAccountHome === 'function') await homes.ensureAccountHome(ownerOf(doc), signal)
      return scoped(doc, visibility, signal, (fs, dir, active, scope) => ({ ...doc, sshHome: scope.home }))
    },
    read(doc, visibility, signal) {
      return scoped(doc, visibility, signal, (fs, dir, active) =>
        forScope(fs, dir, active).read(doc, visibility, active))
    },
    readIfPresent(doc, visibility, signal) {
      return scoped(doc, visibility, signal, (fs, dir, active) =>
        forScope(fs, dir, active).readIfPresent(doc, visibility, active))
    },
    write(doc, visibility, bytes, signal) {
      return scoped(doc, visibility, signal, async (fs, dir, active, scope) => {
        if (visibility === 'public') requireValue(typeof scope.publishReadable === 'function', 503, '公共文件服务尚未就绪')
        const files = forScope(fs, dir, active)
        await files.write(doc, visibility, bytes, active)
        await files.read(doc, visibility, active)
        if (visibility === 'public') {
          // Grant read access only after the stored copy passes the digest check.
          await scope.publishReadable(posix.join(dir, originalPath(doc)))
        }
      })
    },
    async remove(doc, visibility, signal) {
      // Deleted SSH homes are handled by the account archive. Never recreate
      // a login or access a different home using a recycled username.
      if (visibility === 'private') {
        const state = ctx.get('platform.accountLifecycle')?.state?.(ownerOf(doc))
        if (state?.kind === 'member' && state.status === 'deleted') return
      }
      await scoped(doc, visibility, signal, (fs, dir, active) =>
        forScope(fs, dir, active).removeVerified(doc, visibility, active))
    },
    async move(doc, from, to, signal) {
      const bytes = await this.readIfPresent(doc, from, signal)
      if (bytes) await this.write(doc, to, bytes, signal)
      await this.read(doc, to, signal)
      if (bytes) await this.remove(doc, from, signal)
    },
  }
  const local = legacyMigration(managed, old)
  const legacy = legacyMigration(managed, old.legacy)
  return {
    ...managed, storage: 'ssh',
    adopt(doc, signal) { return (doc.storage === 'managed' ? local : legacy).adopt(doc, signal) },
    removeLegacy(doc, signal) { return (doc.storage === 'managed' ? local : legacy).removeLegacy(doc, signal) },
    close: () => old.close(),
  }
}
