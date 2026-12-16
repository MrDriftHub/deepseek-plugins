import type { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-persistence'
import { isCompactCheckpointSource } from '@deepseek-ai/dsh-compaction'
import { extractTextContent } from '@deepseek-ai/dsh-llm/message'
import { requireThat } from './database.ts'
import type { Source, Checkpoint, Item } from './types.ts'

interface Sessions {
  version: 1
  accountOfSession(id: string): string | undefined
  ownsSession(owner: string, id: string): boolean
  isOrdinarySession(owner: string, id: string): boolean
  sessionIds(owner: string): readonly string[]
  sessionIdsForWorkspace(owner: string, id: string): readonly string[]
  hasSessionHistory(owner: string): boolean
}
interface Workspaces {
  version: 1
  workspaceIds(owner: string): readonly string[]
  ownsWorkspace(owner: string, id: string): boolean
  workspace(owner: string, id: string): { title: string } | undefined
}
interface Access {
  authorizeUser(id: string, cap: string): { user: { id: string } } | undefined
}
export class Directory {
  constructor(private ctx: Context) {}
  private get sessions(): Sessions | undefined {
    return this.ctx.get('platform.sessionOwnership.v1')
  }
  private get spaces(): Workspaces | undefined {
    return this.ctx.get('platform.workspaceOwnership.v1')
  }
  active(owner: string) {
    const users: Access | undefined = this.ctx.get('userAuth')
    return !!owner && users?.authorizeUser(owner, 'system.self.access')?.user.id === owner
  }
  owner(id: string) {
    const s = this.sessions
    const owner = s?.version === 1 && s.accountOfSession(id)
    if (owner && this.active(owner) && this.scope(owner, id)) return owner
  }
  workspaces(owner: string) {
    const w = this.spaces
    if (!owner || w?.version !== 1) return []
    return w
      .workspaceIds(owner)
      .filter((id) => w.ownsWorkspace(owner, id))
      .map((id) => ({ id, name: w.workspace(owner, id)?.title || id }))
  }
  valid(owner: string, scope: string) {
    return (
      scope === 'account' ||
      scope === 'ordinary' ||
      (this.spaces?.version === 1 && this.spaces.ownsWorkspace(owner, scope))
    )
  }
  scope(owner: string, id: string) {
    const s = this.sessions
    if (!owner || s?.version !== 1 || !s.ownsSession(owner, id) || s.accountOfSession(id) !== owner) return
    if (s.isOrdinarySession(owner, id)) return 'ordinary'
    return this.workspaces(owner).find((w) => s.sessionIdsForWorkspace(owner, w.id).includes(id))?.id
  }
  visible(owner: string, x: Item) {
    return this.valid(owner, x.scope) && (!x.derived || x.sources.some((s) => !!this.scope(owner, s.session)))
  }
  list(owner: string) {
    const s = this.sessions
    if (!owner || s?.version !== 1) return []
    const map = new Map<string, string>()
    for (const w of this.workspaces(owner))
      for (const id of s.sessionIdsForWorkspace(owner, w.id)) map.set(id, w.id)
    return s.sessionIds(owner).flatMap((id) => {
      const scope = s.isOrdinarySession(owner, id) ? 'ordinary' : map.get(id)
      return scope && s.ownsSession(owner, id) && s.accountOfSession(id) === owner ? [{ id, scope, name: id }] : []
    })
  }
  // A lost grant alone is never proof of deletion. Check authoritative storage as well.
  async deleted(owner: string, id: string) {
    const s = this.sessions,
      storage = this.ctx.get('sessionPersistence')
    if (!storage || !s || s.version !== 1) return false
    s.hasSessionHistory(owner)
    if (s.accountOfSession(id)) return false
    return !(await storage.stat(SessionId(id))) && !s.accountOfSession(id)
  }
  async read(owner: string, id: string, guard: () => void, source?: Source, signal?: AbortSignal) {
    const check = () => {
      guard()
      signal?.throwIfAborted()
      requireThat(this.scope(owner, id))
    }
    check()
    const storage = this.ctx.get('sessionPersistence')
    requireThat(storage, 503, '会话存储服务暂不可用')
    const handle = await storage.open(SessionId(id), 'read', { signal })
    try {
      check()
      // Backends may materialize the full log on every read. Use one read for
      // all checkpoints, or a bounded event range for a single source.
      const length = source ? source.end - source.seq + 1 : undefined
      const { events } = await handle.read(source?.seq ?? 0, length, { signal })
      check()
      return events.flatMap((e): Checkpoint[] =>
        e.type === 'user/message' &&
        (isCompactCheckpointSource(e.data.source) || (source && e.data.source.kind === 'user'))
          ? [
              {
                text: extractTextContent(e.data.content).slice(0, 32000),
                time: e.time,
                source: { session: id, seq: e.seq, end: e.seq },
              },
            ]
          : [],
      )
    } finally {
      await handle.close()
      check()
    }
  }
}
