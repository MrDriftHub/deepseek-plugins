import { posix } from 'node:path'
import { fileReference, legacyMigration, originalFiles } from './originals.js'
import { ownerOf, requireValue } from '../state.js'

// A configured SSH deployment must not silently write into the Web profile
// while the execution provider is still starting or disconnected.
export async function connectOriginals(ctx, namespace, old, repo) {
  const config = repo.settings.get()
  const docs = Array.from(repo.docs.entries(), ([, doc]) => doc)
  const configured = process.env.DSH_EXECUTION_ADMINISTRATOR_HOST && process.env.DSH_EXECUTION_MEMBER_HOST
  const ssh = config.originalStorage === 'ssh' || docs.some(doc => doc.storage === 'ssh') ||
    ((configured || ctx.get('platform.workspaceExecution.v1')) && (!config.originalStorage || !docs.length))
  const storage = ssh ? 'ssh' : 'managed'
  if (storage !== config.originalStorage) await repo.settings.set({ ...config, originalStorage: storage })
  if (!ssh) return { ...old, storage }
  return sshOriginals(ctx, old, process.env.DSH_AUTH_DEPLOYMENT_ADMIN_ID)
}

export function sshOriginals(ctx, old, administrator) {
  async function scoped(doc, visibility, signal, work) {
    signal.throwIfAborted()
    const shared = visibility === 'public'
    requireValue(shared || visibility === 'private', 409, '知识库文件范围无效')
    const execution = ctx.get('platform.workspaceExecution.v1')
    requireValue(execution?.version === 1, 503, 'SSH 工作区文件服务尚未就绪')
    const id = shared ? administrator : ownerOf(doc)
    requireValue(id, 503, 'SSH 文件账号未配置')
    const identity = execution.identity(id)
    const root = identity?.kind === 'deployment-administrator'
    requireValue(identity?.accountId === id && (!shared || root), 403, '知识库文件账号不匹配')
    const scope = await execution.openScope(id, signal)
    try {
      // The authenticated SSH home can differ from the Web login name.
      requireValue(root ? scope.home === '/root' : /^\/home\/[a-z0-9][a-z0-9_.-]{2,63}$/.test(scope.home)
        && scope.home !== '/home/root', 403, 'SSH 个人目录无效')
      if (!shared && doc.sshHome) requireValue(doc.sshHome === scope.home, 409, 'SSH 个人目录已变更')
      const active = scope.connectionSignal ? AbortSignal.any([scope.connectionSignal, signal]) : signal
      const fs = scope.context.get('fs')
      requireValue(fs?.writeBytes && fs.deleteFile, 503, '请使用与 Web 同版本的 SSH 文件服务')
      const base = shared ? '/home' : scope.home
      const directory = posix.join(base, '.rag')
      const target = await fs.resolve(directory, { signal: active })
      requireValue(fs.processPath(target) === directory, 409, '知识库目录已变更')
      return await work(fs, directory, active, scope)
    } finally {
      await scope.dispose()
    }
  }

  function forScope(fs, directory, active) {
    return originalFiles((doc, visibility, signal, work) => {
      const library = posix.dirname(posix.join(posix.dirname(directory), fileReference(doc)))
      return work(fs, library, posix, active, directory)
    })
  }

  const managed = {
    async prepare(doc, visibility, signal) {
      if (visibility !== 'private' || doc.sshHome) return doc
      const homes = ctx.get('platform.workspaceOwnership.v1')
      if (homes?.ensureAccountHome) await homes.ensureAccountHome(ownerOf(doc), signal)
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
        const files = forScope(fs, dir, active)
        await files.write(doc, visibility, bytes, active)
        await files.read(doc, visibility, active)
        if (visibility === 'public') {
          // fs.writeBytes publishes a 0600 file. Only grant public read access
          // to the verified original, never to an untrusted display filename.
          const result = await scope.context.get('subprocess').spawn({
            argv: ['/usr/bin/chmod', '0644', '--', posix.join('/home', fileReference(doc))],
            cwd: '/', signal: active, graceMs: 1000,
            stdio: { stdin: 'ignore', stdout: { maxBytes: 1024 }, stderr: { maxBytes: 1024 } },
          }).done
          requireValue(result.exitCode === 0, 503, '无法设置公共原件读取权限')
        }
      })
    },
    async remove(doc, visibility, signal) {
      // Deleted SSH homes are handled by the account archive. Never recreate
      // a login or access a different home using a recycled username.
      if (visibility === 'private') {
        const state = ctx.get('platform.accountLifecycle.v1')?.state(ownerOf(doc))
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
