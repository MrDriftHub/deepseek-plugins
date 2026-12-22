import type { ConnectionConfig as ConnectionFields, ConnectionPrompt } from '../contracts/connection.js'
import type { PromptSettings } from '../shared/prompt.js'

export type { SslMode } from '../contracts/connection.js'
export interface ConnectionConfig extends ConnectionFields {
  hasPassword?: boolean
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
  if (res.status === 401 || (path === '/connections' && method === 'GET' && res.status === 403)) {
    managementAccess.dispatchEvent(new Event('denied'))
  }
  const value = await res.json()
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
  saveConnection: (conn: ConnectionConfig, create = false, signal?: AbortSignal) => request('/connections', 'POST', { ...conn, create }, signal),
  saveScope: (id: string, tables: string[], signal?: AbortSignal) =>
    patchConnection(id, { tables }, signal),
  saveConnectionPrompt: (id: string, prompt: ConnectionPrompt, signal?: AbortSignal) =>
    patchConnection(id, prompt, signal),
  setEnabled: (id: string, enabled: boolean, signal?: AbortSignal) =>
    patchConnection(id, { enabled }, signal),
  deleteConnection: (id: string, signal?: AbortSignal) => request(`/connections/${encodeURIComponent(id)}`, 'DELETE', undefined, signal),
  testConnection: (conn: ConnectionConfig, signal?: AbortSignal) => request<{ elapsedMs: number }>('/test', 'POST', conn, signal),
  schema: (connectionId: string, signal?: AbortSignal) => request<QueryResult>('/schema', 'POST', { connectionId, all: true }, signal),
  functions: (connectionId: string, signal?: AbortSignal) => request<QueryResult>('/functions', 'POST', { connectionId }, signal),
  describe: (connectionId: string, table: string, signal?: AbortSignal) => request<QueryResult>('/describe', 'POST', { connectionId, table }, signal),
  preview: (connectionId: string, table: string, signal?: AbortSignal) => request<QueryResult>('/preview', 'POST', { connectionId, table }, signal),
  query: (connectionId: string, sql: string, signal?: AbortSignal) => request<QueryResult>('/query', 'POST', { connectionId, sql }, signal),
  getPrompt: (signal?: AbortSignal) => request<{ prompt: PromptSettings; defaults: PromptSettings }>('/prompt', 'GET', undefined, signal),
  savePrompt: (prompt: PromptSettings, signal?: AbortSignal) => request<{ ok: boolean; prompt: PromptSettings }>('/prompt', 'PUT', { prompt }, signal),
}
