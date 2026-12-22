interface Session {
  id: string
  blank: boolean
  origin?: string
  running: boolean
  retainedBy: { mainView?: number }
}
export interface SessionList { phase: string; ids: string[]; byId: Record<string, Session> }
export interface WorkspaceList {
  phase: string
  items: { sessionIds: string[] }[]
  archivedSessionIds: string[]
}
interface Status { accountKey: string; autoOpen: boolean; sessionIds: string[] }

export async function readStatus(signal: AbortSignal): Promise<Status | undefined> {
  try {
    const response = await fetch('/plugins/ui-chat/v1/state', {
      signal, credentials: 'same-origin', cache: 'no-store', redirect: 'error',
    })
    if (response.status !== 200) return
    const state = await response.json()
    if (typeof state?.accountKey === 'string' && state.accountKey && typeof state.autoOpen === 'boolean'
      && Array.isArray(state.sessionIds) && state.sessionIds.every((id: unknown) => typeof id === 'string')) return state
  } catch { /* During login or a missing Host service, preserve native navigation. */ }
}

export function reusable(known: Set<string>, sessions: SessionList, workspaces: WorkspaceList) {
  const occupied = new Set(workspaces.items.flatMap(row => row.sessionIds))
  const eligible = (id: string) => {
    const row = sessions.byId[id]
    return known.has(id) && row?.blank && !row.running && !row.origin
      && !occupied.has(id) && !workspaces.archivedSessionIds.includes(id)
  }
  return sessions.ids.find(id => sessions.byId[id]?.retainedBy.mainView && eligible(id))
    ?? sessions.ids.find(eligible)
}
