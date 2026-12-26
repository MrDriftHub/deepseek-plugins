import type { Context } from '@deepseek-ai/cordis'

export const sessionOwnership = 'platform.sessionOwnership'
interface Sessions {
  accountOfSession(id: string): string | undefined
  ownsSession(owner: string, id: string): boolean
  isOrdinarySession(owner: string, id: string): boolean
  sessionIdsForWorkspace(owner: string, id: string): readonly string[]
}
interface Workspaces {
  workspaceIds(owner: string): readonly string[]
  ownsWorkspace(owner: string, id: string): boolean
}
interface Access {
  authorizeUser(id: string, cap: string): { user: { id: string } } | undefined
}

export class HistoryError extends Error {}

function resolve(ctx: Context, session: string) {
  const sessions: Sessions | undefined = ctx.get(sessionOwnership)
  const users: Access | undefined = ctx.get('userAuth')
  const owner = sessions?.accountOfSession(session)
  if (!owner || !sessions?.ownsSession(owner, session) ||
      users?.authorizeUser(owner, 'system.self.access')?.user.id !== owner) return
  if (sessions.isOrdinarySession(owner, session)) return { owner, workspace: undefined }
  const spaces: Workspaces | undefined = ctx.get('platform.workspaceOwnership')
  const workspace = spaces?.workspaceIds(owner).find(id =>
    spaces.ownsWorkspace(owner, id) && sessions.sessionIdsForWorkspace(owner, id).includes(session))
  if (workspace) return { owner, workspace }
}

export function authorize(ctx: Context, session: string, signal: AbortSignal) {
  signal.throwIfAborted()
  const binding = resolve(ctx, session)
  if (!binding) throw new HistoryError('无权读取当前线程')
  return {
    ...binding, session,
    check() {
      signal.throwIfAborted()
      const current = resolve(ctx, session)
      if (current?.owner !== binding.owner || current.workspace !== binding.workspace)
        throw new HistoryError('当前线程的访问权限已变更')
    },
  }
}
