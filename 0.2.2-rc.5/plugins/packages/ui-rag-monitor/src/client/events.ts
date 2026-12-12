import type { Key } from './locales'

export const kinds = ['search', 'index', 'read'] as const
export const periods = ['1h', '24h', '7d'] as const
export const statuses = ['success', 'degraded', 'failed', 'cancelled'] as const
export type Kind = typeof kinds[number]
type Status = typeof statuses[number]

export interface Query {
  kind: Kind
  window: typeof periods[number]
  status: Status | 'all'
  page: number
  pageSize: number
}
export interface Activity {
  requestId: string
  timestamp: string
  kind: Kind
  durationMs: number
  status: Status
  source: Key
  stage: Key
  scope?: Key
  mode?: Key
  dimension?: number
  counts?: { text: number, vector: number, fusion: number, rerank: number, returned: number }
  timingsMs?: Partial<Record<Key, number>>
  degraded?: Key[]
  strategy?: Key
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

export async function fetchReport(query: Query, libraryId: string | undefined, signal: AbortSignal): Promise<Report> {
  const params = new URLSearchParams()
  if (libraryId) params.set('libraryId', libraryId)
  for (const [name, value] of Object.entries(query)) params.set(name, String(value))
  const response = await fetch('/api/ui-rag-monitor/events?' + params, {
    credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal,
  })
  if (!response.ok) throw new Error([401, 403].includes(response.status) ? 'denied' : 'error')
  return response.json()
}
