import type { ConnectionConfig } from '../api.js'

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
