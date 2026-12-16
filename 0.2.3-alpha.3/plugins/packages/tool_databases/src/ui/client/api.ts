import type { ConnectionPrompt, PromptSettings } from '../../prompt.js'

export type SslMode = 'disable' | 'require' | 'verify-full'
export interface ConnectionConfig extends Partial<ConnectionPrompt> {
  id: string; host?: string; port?: number; user?: string; database?: string
  password?: string; hasPassword?: boolean; tables?: string[]; enabled?: boolean
  sslMode?: SslMode; sslCa?: string
}
export interface QueryResult {
  columns: string[]; rows: (string | null)[][]; rowCount: number; elapsedMs: number
  truncated: boolean; truncatedBytes?: boolean; output: string
}
const BASE = '/plugins/dsh-db'
const managementAccess = new EventTarget()

export function onManagementDenied(listener: () => void): () => void {
  managementAccess.addEventListener('denied', listener)
  return () => managementAccess.removeEventListener('denied', listener)
}

async function request<T>(path: string, method: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(BASE + path, { method, signal, headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (res.status === 401) managementAccess.dispatchEvent(new Event('denied'))
  const value = await res.json()
  if (res.status === 403 && value.code === 'DB_ADMIN_REQUIRED') managementAccess.dispatchEvent(new Event('denied'))
  if (!res.ok || value.ok === false) throw new Error(typeof value.error === 'string' ? value.error : `HTTP ${res.status}`)
  return value as T
}
function patchConnection<T extends Pick<ConnectionConfig, 'tables' | 'businessDescription' | 'usageGuide' | 'enabled'>>(
  id: string, patch: T, signal?: AbortSignal,
) {
  return request<T>(`/connections/${encodeURIComponent(id)}`, 'PATCH', patch, signal)
}

export const api = {
  listConnections: (signal?: AbortSignal) => request<{ connections: ConnectionConfig[] }>('/connections', 'GET', undefined, signal),
  saveConnection: (conn: ConnectionConfig, create = false) => request('/connections', 'POST', { ...conn, create }),
  saveScope: (id: string, tables: string[], signal?: AbortSignal) =>
    patchConnection(id, { tables }, signal),
  saveConnectionPrompt: (id: string, prompt: ConnectionPrompt, signal?: AbortSignal) =>
    patchConnection(id, prompt, signal),
  setEnabled: (id: string, enabled: boolean, signal?: AbortSignal) =>
    patchConnection(id, { enabled }, signal),
  deleteConnection: (id: string) => request(`/connections/${encodeURIComponent(id)}`, 'DELETE'),
  testConnection: (conn: ConnectionConfig, signal?: AbortSignal) => request<{ elapsedMs: number }>('/test', 'POST', conn, signal),
  schema: (connectionId: string, signal?: AbortSignal) => request<QueryResult>('/schema', 'POST', { connectionId, all: true }, signal),
  functions: (connectionId: string, signal?: AbortSignal) => request<QueryResult>('/functions', 'POST', { connectionId }, signal),
  describe: (connectionId: string, table: string, signal?: AbortSignal) => request<QueryResult>('/describe', 'POST', { connectionId, table }, signal),
  preview: (connectionId: string, table: string, signal?: AbortSignal) => request<QueryResult>('/preview', 'POST', { connectionId, table }, signal),
  query: (connectionId: string, sql: string, signal?: AbortSignal) => request<QueryResult>('/query', 'POST', { connectionId, sql }, signal),
  getPrompt: (signal?: AbortSignal) => request<{ prompt: PromptSettings; defaults: PromptSettings }>('/prompt', 'GET', undefined, signal),
  savePrompt: (prompt: PromptSettings, signal?: AbortSignal) => request<{ ok: boolean; prompt: PromptSettings }>('/prompt', 'PUT', { prompt }, signal),
}
