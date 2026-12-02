import type { ConnectionConfig } from './api.js'

export interface TableItem {
  schema: string
  name: string
  fullName: string
  type: 'BASE TABLE' | 'VIEW' | 'MATERIALIZED VIEW'
  comment?: string | null
  /** 列数（来自目录查询，不需要额外 describe）。 */
  columnCount?: number
  /** 有注释的列数；为 0 说明这个视图对模型不可自解释。 */
  commentedColumns?: number
}

/** 字段注释覆盖率，用来提示「这个视图需不需要补 COMMENT」。 */
export function coverageLabel(item: TableItem): string {
  const total = item.columnCount ?? 0
  if (total === 0) return ''
  return `注释 ${item.commentedColumns ?? 0}/${total}`
}

export function createConnectionId(): string {
  const crypto = globalThis.crypto
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()

  // Insecure origins still provide getRandomValues, which can generate a UUID v4.
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export function connectionName(connection: Pick<ConnectionConfig, 'id' | 'database'>): string {
  return connection.database || connection.id
}

export function connectionEndpoint(connection: Pick<ConnectionConfig, 'host' | 'port'>): string {
  const host = connection.host ?? 'localhost'
  const address = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host
  return `${address}:${connection.port ?? 5432}`
}
