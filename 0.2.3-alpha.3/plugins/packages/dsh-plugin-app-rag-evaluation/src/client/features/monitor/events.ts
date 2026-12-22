import { useEffect, useState } from 'react'
import type { MonitorTab } from '../../shared/api'
import type { MonitorKey } from '../../shared/monitor-locales'

export const kinds = { retrieval: 'search', indexing: 'index', reading: 'read' } as const
export const periods = ['1h', '24h', '7d'] as const
export const statuses = ['success', 'degraded', 'failed', 'cancelled'] as const
export const readSources = ['tool', 'aiSearch', 'preview', 'generation', 'report', 'plugin'] as const
export type Kind = typeof kinds[MonitorTab]
type Status = typeof statuses[number]

export interface Query {
  kind: Kind
  window: typeof periods[number]
  status: Status | 'all'
  source: typeof readSources[number] | 'all'
  page: number
  pageSize: number
}
export interface Activity {
  requestId: string
  timestamp: string
  kind: Kind
  durationMs: number
  status: Status
  source: MonitorKey
  tool?: 'rag_read' | 'rag_search'
  stage: MonitorKey
  scope?: MonitorKey
  mode?: MonitorKey
  dimension?: number
  counts?: { text: number, vector: number, fusion: number, rerank: number, returned: number }
  timingsMs?: Partial<Record<MonitorKey, number>>
  degraded?: MonitorKey[]
  strategy?: MonitorKey
  chunks?: number
  vectors?: number
  reusedChunks?: boolean
  characters?: number
  hasMore?: boolean
}
export interface Report {
  page: number
  pageSize: number
  total: number
  summary: Record<Status | 'total' | 'averageMs' | 'p95Ms', number>
  events: Activity[]
}

interface Request {
  query: Query
  libraryId: string
  global: boolean
}

type Result = {
  request: Request
  data?: Report
  error?: 'monitorDenied' | 'monitorError'
}

async function fetchReport({ query, libraryId, global }: Request, signal: AbortSignal): Promise<Report> {
  if (!libraryId && !global) throw new Error('denied')
  const params = new URLSearchParams()
  if (libraryId) params.set('libraryId', libraryId)
  const { source, ...filters } = query
  for (const [name, value] of Object.entries(filters)) params.set(name, String(value))
  if (query.kind === 'read' && source !== 'all') params.set('source', source)
  const response = await fetch('/api/ui-rag-monitor/events?' + params, {
    credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal,
  })
  if (!response.ok) throw new Error([401, 403].includes(response.status) ? 'denied' : 'error')
  return response.json()
}

// Retain a table only when its event kind, library and role still match.
// Request object identity also distinguishes a retry with identical filters.
export function useRecords(request?: Request) {
  const [result, set] = useState<Result>()
  useEffect(() => {
    if (!request) { set(undefined); return }
    const controller = new AbortController()
    fetchReport(request, controller.signal).then(data => {
      if (!controller.signal.aborted) set({ request, data })
    }).catch(error => {
      if (!controller.signal.aborted) set({ request, error: error.message === 'denied' ? 'monitorDenied' : 'monitorError' })
    })
    return () => controller.abort()
  }, [request])
  const previous = result?.request
  const current = previous === request
  const sameView = previous && request && previous.libraryId === request.libraryId &&
    previous.global === request.global && previous.query.kind === request.query.kind
  return {
    pending: !!request && !current,
    data: sameView ? result?.data : undefined,
    displayed: sameView ? previous.query : undefined,
    error: current ? result?.error : undefined,
  }
}
