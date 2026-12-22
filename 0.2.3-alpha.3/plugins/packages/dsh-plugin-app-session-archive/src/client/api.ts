import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { BatchAction } from './model.ts'

interface AccountSnapshot {
  readonly ready: boolean
  readonly scope: string
  readonly state: {
    readonly enabled: boolean
    readonly approval: string
    readonly capabilities: readonly string[]
  }
}

/** The session-scoped public projection from user-auth. */
export interface AccountSource {
  getSnapshot(): AccountSnapshot | undefined
  subscribe(listener: () => void): () => void
}

export function canManageData(snapshot: AccountSnapshot | undefined): boolean {
  return snapshot?.ready === true && snapshot.scope === 'session'
    && snapshot.state.enabled && snapshot.state.approval === 'approved'
    && snapshot.state.capabilities.includes('system.self.access')
}

export type ArchiveTab = 'unarchived' | 'archived'
export interface DataOperations {
  readonly sessions: Context['sessions']['list']
  readonly workspaces: Context['workspaces']['list']
  refreshSessions(): Promise<void>
  readMissingMetadata(signal: AbortSignal): () => void
  change(action: BatchAction, id: SessionId, signal?: AbortSignal): Promise<void>
  readonly deletionAvailability: {
    getSnapshot(): boolean | undefined
    subscribe(listener: () => void): () => void
  }
  deleteSession(id: SessionId, signal: AbortSignal): Promise<SessionDeletionResult>
}

export type SessionDeletionResult = 'deleted' | 'deleting' | 'descendants' | 'active' | 'archive-required'
  | 'unavailable' | 'disabled' | 'failed'

const deletionPath = '/session-deletion/v1'
const archiveTimeoutMs = 8000

/** The authenticated Web index supplies this hint. Every deletion is authorized again by the Host. */
export function openingDeletionAvailability(): boolean | undefined {
  const hint = (globalThis as typeof globalThis & { DSH_SESSION_DELETION_V1?: { available?: unknown } })
    .DSH_SESSION_DELETION_V1?.available
  return typeof hint === 'boolean' ? hint : undefined
}

export function createOperations(
  ctx: Context, account: AccountSource, lifetime: AbortSignal, tabs: readonly ArchiveTab[], initialDeletionAvailability?: boolean,
): DataOperations {
  function requireAccount(): void {
    if (lifetime.aborted || !canManageData(account.getSnapshot())) throw new Error('Account is unavailable')
  }

  let available = !lifetime.aborted && canManageData(account.getSnapshot()) ? initialDeletionAvailability : false
  const listeners = new Set<() => void>()
  const publishAvailability = (next: boolean) => {
    if (lifetime.aborted || available === next) return
    available = next
    for (const listener of listeners) listener()
  }
  // A reconnect starts a new account scope without receiving a fresh HTML document.
  // Resolve its hint once, before any panel mounts, and unblock Restore on failure.
  if (available === undefined) {
    const signal = AbortSignal.any([lifetime, AbortSignal.timeout(5000)])
    void fetch(deletionPath, { credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal })
      .then(async response => response.status === 200 && (await response.json())?.available === true)
      .then(value => publishAvailability(value && canManageData(account.getSnapshot())), () => publishAvailability(false))
  }

  const workspaces = ctx.workspaces.list
  const sessions = ctx.sessions.list
  return {
    sessions: {
      getSnapshot: () => sessions.getSnapshot(),
      subscribe: listener => sessions.subscribe(listener),
    },
    workspaces: {
      getSnapshot: () => workspaces.getSnapshot(),
      subscribe: listener => workspaces.subscribe(listener),
    },
    refreshSessions: () => ctx.sessions.refresh(),
    readMissingMetadata(signal) {
      const requested = new Set<SessionId>()
      let inFlight = 0
      const fill = (): void => {
        if (lifetime.aborted || signal.aborted || inFlight >= 4 || !canManageData(account.getSnapshot())) return
        const snapshot = sessions.getSnapshot()
        const archived = new Set(workspaces.getSnapshot().archivedSessionIds)
        for (const id of snapshot.ids) {
          if (!tabs.includes(archived.has(id) ? 'archived' : 'unarchived')) continue
          const fields = snapshot.byId[id]?.projectionValues
          if ((fields && 'title' in fields && fields.sessionListMetadata !== undefined) || requested.has(id)) continue
          requested.add(id)
          inFlight++
          // Cold catalog rows may only have a header. The Session facade
          // reads the missing projections without retaining or opening it.
          void ctx.sessions.refreshProjections(id).catch(() => {}).finally(() => {
            inFlight--
            fill()
          })
          if (inFlight >= 4) break
        }
      }
      const stop = sessions.subscribe(fill)
      fill()
      return stop
    },
    async change(action, id, operation = lifetime) {
      requireAccount()
      operation.throwIfAborted()
      const targetArchived = action === 'archive'
      const endpoint = targetArchived ? 'workspace/archiveSession' : 'workspace/unarchiveSession'
      const signal = AbortSignal.any([lifetime, operation, AbortSignal.timeout(archiveTimeoutMs)])
      const checkObservation = () => {
        const workspaceState = workspaces.getSnapshot()
        const sessionState = sessions.getSnapshot()
        if (workspaceState.phase === 'ready' && workspaceState.state === 'idle'
          && sessionState.phase === 'ready' && sessionState.ids.includes(id)
          && workspaceState.archivedSessionIds.includes(id) === targetArchived) return
        throw Object.assign(new Error('Workspace change could not be confirmed'), {
          code: 'data-management/result-unconfirmed',
        })
      }
      const connection = ctx.get('connection') as ConnectionHandle | undefined
      if (!connection) throw new Error('Connection is unavailable')
      let reply: Awaited<ReturnType<ConnectionHandle['rpc']['call']>>
      try {
        // These published Remote methods have no signal argument on their generated facade.
        // Use the official transport with the same Gateway endpoint and generated wire payload.
        reply = await connection.rpc.call('/api', endpoint, { args: { request: { sessionId: id } } }, signal)
      } catch {
        requireAccount()
        operation.throwIfAborted()
        return checkObservation()
      }
      requireAccount()
      operation.throwIfAborted()
      if (!reply.ok) {
        if (reply.error.code === 'gateway/cancelled') return checkObservation()
        throw reply.error
      }
      const value = reply.value
      if (typeof value !== 'object' || value === null || !('archivedSessionIds' in value)
        || !Array.isArray(value.archivedSessionIds) || value.archivedSessionIds.some(item => typeof item !== 'string')
        || value.archivedSessionIds.includes(id) !== targetArchived) {
        checkObservation()
      }
    },
    deletionAvailability: {
      getSnapshot: () => available,
      subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
    },
    async deleteSession(sessionId, signal) {
      if (lifetime.aborted || !canManageData(account.getSnapshot())) return 'unavailable'
      try {
        const response = await fetch(deletionPath, {
          method: 'POST', credentials: 'same-origin', redirect: 'error', signal,
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId }),
        })
        if (lifetime.aborted || !canManageData(account.getSnapshot()) || response.status === 401 || response.status === 403) {
          return 'unavailable'
        }
        const payload = await response.json().catch(() => undefined) as {
          status?: unknown
          error?: { code?: unknown }
        } | undefined
        if (response.status === 200 && payload?.status === 'deleted') return 'deleted'
        if (response.status === 202 && payload?.status === 'deleting') return 'deleting'
        switch (payload?.error?.code) {
          case 'SESSION_DELETE_DESCENDANTS': return 'descendants'
          case 'SESSION_DELETE_ACTIVE': return 'active'
          case 'SESSION_DELETE_ARCHIVE_REQUIRED': return 'archive-required'
          case 'SESSION_DELETE_NOT_FOUND': return 'unavailable'
          case 'SESSION_DELETE_UNAVAILABLE': return 'disabled'
          default: return 'failed'
        }
      } catch {
        return 'failed'
      }
    },
  }
}
