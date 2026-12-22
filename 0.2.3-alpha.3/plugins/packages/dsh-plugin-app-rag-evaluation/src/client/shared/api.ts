import type { evaluationAccess } from '../../permissions.js'
import { useEffect, useState } from 'react'
import { zh, type Key } from './locales'

export type Access = ReturnType<typeof evaluationAccess>
export const monitorTabs = ['retrieval', 'indexing', 'reading'] as const
export type MonitorTab = typeof monitorTabs[number]
export type Tab = 'dashboard' | 'questions' | 'tasks' | 'report' | MonitorTab | 'settings'
export type Mode = 'text' | 'vector' | 'hybrid'
export type Filter = 'all' | 'miss' | 'error'
export interface Named { id: string; name: string }
export interface Config { mode: Mode; limit: number; textCandidates: number; vectorCandidates: number }
export interface Library extends Named { enabled: boolean }
export interface MonitorScope { global: boolean; libraries: Named[] }
export interface Boot { libraries: Library[]; config: Config | {limit?: number}; monitoring?: MonitorScope }
export interface Scope { kind: 'enabled' | 'selected'; libraries: Named[]; unavailable: number }
export interface Documents { items: Named[]; more: boolean; incomplete: boolean }
export interface Reference {
  query: string; documentId: string | null; document: string | null; expected: string
  libraryId: string | null; library: string | null
}
export interface Question extends Reference { id: string; revision: string; documentId: string; libraryId: string; library: string }
export interface Outcome extends Reference {
  outside?: boolean; restricted?: boolean
  rank: number; ms: number; degraded: string[]; error?: 'unavailable' | 'index' | 'search' | 'timeout'
}
export type Sampling = 'stratified' | 'random' | 'documents' | 'specific' | 'incremental' | 'full'
export type Replay = 'repeat' | 'missed' | 'retry' | 'resume' | 'resample'
export interface Run {
  strategy: Sampling | Replay; eligible: number; requested?: number; sourceRunId?: string
  scope: Scope
  id: string; mode: Mode; limit: number; started: number; rerank: boolean; total: number
  done: number; evaluated: number; errors: number; degraded: number; hits: number
  average: number | null; rate: number | null
  status: 'running' | 'completed' | 'partial' | 'failed' | 'interrupted' | 'cancelled' | 'changed'
}
export interface Base { count: number; counts: Record<string, number>; active: Run | null }
export interface List<T> extends Base { page: number; pageSize: number; total: number; items: T[] }
export interface Report extends List<Outcome> {
  task: Run | null; history: Pick<Run, 'id' | 'started' | 'mode' | 'limit' | 'scope' | 'strategy' | 'total'>[]
}
export interface Detail extends Base {
  task: Run; index: number; total: number; row: Outcome; hits: ({ name: string; text: string; libraryId: string; library: string } | null)[]
}
export interface Metrics {
  evaluated: number; errors: number; skipped: number; hits: number; duration: number; ranks: number[]
  inScope: number; returned: number; documentHits: number
}
export interface Dashboard extends Base {
  tasks: number; totals: Metrics; modes: Record<Mode, Metrics>; hasHistory: boolean; limits: number[]
  days: { date: string; totals: Metrics; modes: Record<Mode, Metrics> }[]
  libraries: (Named & { totals: Metrics; days: Record<string, Metrics> })[]
  frequent: { query: string; libraryId: string; count: number }[]
}
export type Data = Dashboard | List<Question> | List<Run> | Report | Detail
export type Body = Record<string, unknown>
export class Fault extends Error {
  constructor(readonly key: Key) { super(key) }
}
export async function request<T>(body: Body, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api/ui-rag-eval', {
    method: 'POST', cache: 'no-store', credentials: 'same-origin', signal,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  if (!response.ok) {
    const code = (await response.json().catch(() => null))?.error
    throw new Fault(Object.prototype.hasOwnProperty.call(zh, code) ? code : 'unavailable')
  }
  return response.json()
}

export function useDebounced(text: string, ms: number) {
  const [value, set] = useState(text)
  useEffect(() => {
    if (!text.trim()) { set(''); return }
    const timer = window.setTimeout(() => set(text.trim()), ms)
    return () => clearTimeout(timer)
  }, [text, ms])
  return text.trim() ? value : ''
}

// Commit the first page and its keyword together, even when the input is debounced.
export function useSearchPage(search: string) {
  const [cursor, move] = useState<{ search: string; page: number }>()
  useEffect(() => {
    if (cursor && cursor.search !== search) move(undefined)
  }, [cursor, search])
  const page = cursor?.search === search ? cursor.page : 1
  return [page, (page: number) => move({ search, page })] as const
}

// Only a live task causes another read. Requests are serialized, keyed by
// the complete view, and discarded on page, account or selection changes.
interface QueryResult<T> {
  data?: T
  previous?: T
  error?: Key
}

export function useQuery<T>(payload: Body | null, refresh = 0, monitor = false): QueryResult<T> {
  const key = JSON.stringify(payload)
  const [state, set] = useState<{ key: string; action: unknown; data?: T; error?: Key }>()
  useEffect(() => {
    if (key === 'null') {
      set(undefined)
      return
    }
    // A rejected read is final only for that attempt. A retry or a quick
    // round trip to this tab must not replay its error.
    set(previous => previous?.error ? undefined : previous)
    const body: Body = JSON.parse(key)
    const action = body.action
    const controller = new AbortController()
    let timer: number | undefined
    let running = false
    let pending = false
    async function read() {
      if (pending || controller.signal.aborted) return
      pending = true
      try {
        const data = await request<T>(body, controller.signal)
        if (controller.signal.aborted) return
        set({ key, action, data })
        running = monitor && !!(data as Base).active
        if (running && !document.hidden) timer = window.setTimeout(read, 1300)
      } catch (error) {
        running = false
        if (!controller.signal.aborted) set({ key, action, error: error instanceof Fault ? error.key : 'loadError' })
      } finally { pending = false }
    }
    const onVisibility = () => {
      clearTimeout(timer)
      if (running && !document.hidden) void read()
    }
    void read()
    if (monitor) document.addEventListener('visibilitychange', onVisibility)
    return () => {
      controller.abort()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [key, refresh, monitor])
  // Only the exact request may supply actionable data. A previous result
  // belongs to this hook and action, never a global cache or another account.
  if (!payload || !state || state.action !== payload.action) return {}
  return state.key === key ? state : { previous: state.data }
}
