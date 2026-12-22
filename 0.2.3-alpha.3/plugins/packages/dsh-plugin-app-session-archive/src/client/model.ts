import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceSnapshot, WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

export interface SessionRow {
  readonly id: SessionId
  readonly title?: string
  readonly workspaceTitle?: string
  readonly archived: boolean
  readonly updatedAt?: number
}

/** The two account-scoped feeds carry complementary metadata and archive membership. */
export function buildRows(workspaces: WorkspaceSnapshot, sessions: SessionListState): SessionRow[] {
  const archived = new Set(workspaces.archivedSessionIds)
  const workspaceBySession = new Map<SessionId, WorkspaceView>()
  for (const workspace of workspaces.items) {
    for (const id of workspace.sessionIds) workspaceBySession.set(id, workspace)
  }

  const rows: SessionRow[] = []
  for (const id of new Set([...sessions.ids, ...archived])) {
    const session = sessions.byId[id]
    // The workspace stream can report archive membership before the session catalog arrives.
    if (session?.blank !== false || session.origin === 'subagent') continue
    const workspace = workspaceBySession.get(id)
    rows.push({
      id,
      title: session.title?.trim() || undefined,
      workspaceTitle: workspace?.title,
      archived: archived.has(id),
      updatedAt: session.updatedAt,
    })
  }
  return rows.sort((a, b) => (b.updatedAt ?? -Infinity) - (a.updatedAt ?? -Infinity) || a.id.localeCompare(b.id))
}

function asObject(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

export type BatchAction = 'archive' | 'restore'
export type BatchFailure = 'active' | 'unavailable' | 'unconfirmed' | 'unknown'
export type BatchResult = { readonly row: SessionRow; readonly action: BatchAction } & (
  | { readonly status: 'succeeded'; readonly failure?: never }
  | { readonly status: 'failed'; readonly failure: BatchFailure }
)

/** Each item gets its own server authorization and outcome. Reuse the failed rows to retry. */
export async function runSessionBatch(
  action: BatchAction,
  rows: readonly SessionRow[],
  change: (action: BatchAction, id: SessionId, signal?: AbortSignal) => Promise<void>,
  report: (result: BatchResult) => void,
  signal?: AbortSignal,
): Promise<void> {
  for (const row of rows) {
    if (signal?.aborted) return
    let result: BatchResult
    try {
      await change(action, row.id, signal)
      result = { row, action, status: 'succeeded' }
    } catch (error) {
      result = { row, action, status: 'failed', failure: batchFailure(error) }
    }
    if (signal?.aborted) return
    report(result)
  }
}

function batchFailure(error: unknown): BatchFailure {
  const failure = asObject(error)
  const code = asObject(failure?.rpcError)?.code ?? failure?.code
  switch (code) {
    case 'data-management/result-unconfirmed':
    case 'gateway/cancelled': return 'unconfirmed'
    case 'workspace/session-active': return 'active'
    case 'remote-access/denied':
    case 'gateway/forbidden':
    case 'session/not-found': return 'unavailable'
    default: return 'unknown'
  }
}
