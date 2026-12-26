import type { ConnectionConfig, SslMode } from '../../contracts/connection.js'
import type { DocumentStore } from '../../contracts/persistence.js'
import { randomUUID } from 'node:crypto'
import { seal, unseal } from './connection-vault.js'
import { DESCRIPTION_LIMIT } from '../../shared/prompt.js'
import { InputError, objectBody, validateText } from './validation.js'
import { isValidTableName } from '../query/guard.js'

const SSL_MODES: readonly SslMode[] = ['disable', 'require', 'verify-full']

export function normalizeConnection(value: unknown): ConnectionConfig {
  const body = objectBody(value)
  if (typeof body.id !== 'string' || !/^[\w.-]{1,64}$/.test(body.id.trim())) throw new InputError('连接 ID 必须为 1–64 位字母、数字、下划线、点或连字符')
  const conn: ConnectionConfig = { id: body.id.trim(), enabled: body.enabled !== false }
  for (const key of ['host', 'user', 'database', 'password'] as const) {
    const value = body[key]
    if (value === undefined) continue
    if (typeof value !== 'string' || value.includes('\0')) throw new InputError(`${key} 必须为有效字符串`)
    if (key !== 'password' && !value.trim()) throw new InputError(`${key} 不能为空`)
    conn[key] = key === 'password' ? value : value.trim()
  }
  // libpq 会把含 '=' 或 URI 的 -d 值当成连接串，这里直接拒绝。
  if (conn.database && /[=]|^postgres(?:ql)?:\/\//i.test(conn.database)) throw new InputError('数据库名不能是连接字符串')
  if (body.port !== undefined) {
    if (!Number.isInteger(body.port) || Number(body.port) < 1 || Number(body.port) > 65535) throw new InputError('端口必须为 1–65535 的整数')
    conn.port = body.port as number
  }
  if (body.sslMode !== undefined) {
    if (typeof body.sslMode !== 'string' || !SSL_MODES.includes(body.sslMode as SslMode)) throw new InputError('sslMode 必须为 disable / require / verify-full')
    conn.sslMode = body.sslMode as SslMode
  }
  if (body.sslCa !== undefined) {
    if (typeof body.sslCa !== 'string' || !body.sslCa.trim() || body.sslCa.includes('\0')) throw new InputError('sslCa 必须为 PEM 证书文本')
    conn.sslCa = body.sslCa
  }
  if (body.tables !== undefined) {
    if (!Array.isArray(body.tables) || body.tables.some(t => typeof t !== 'string' || !isValidTableName(t))) throw new InputError('表名必须为 table 或 schema.table')
    conn.tables = [...new Set(body.tables as string[])]
  }
  if (body.businessDescription !== undefined) conn.businessDescription = validateText(body.businessDescription, DESCRIPTION_LIMIT)
  if (body.usageGuide !== undefined) conn.usageGuide = validateText(body.usageGuide)
  // 只接受连接参数，忽略前端的 hasPassword 等派生字段。
  return conn
}

export function normalizeConnections(value: unknown): ConnectionConfig[] {
  if (!Array.isArray(value)) throw new InputError('connections 必须为数组')
  const entries = value.map(normalizeConnection)
  if (new Set(entries.map(c => c.id)).size !== entries.length) throw new InputError('连接 ID 不能重复')
  return entries
}

export function publicConnection(conn: ConnectionConfig) {
  const { password, ...rest } = conn
  return { ...rest, hasPassword: password !== undefined && password.length > 0 }
}

export async function openConnections(store: DocumentStore) {
  async function read() {
    const saved = await store.read()
    return { revision: saved?.revision ?? 'default', connections: saved ? normalizeConnections(await unseal(saved.value)) : [] }
  }
  let state = await read()
  let queue: Promise<unknown> = Promise.resolve()
  return {
    get connections() { return state.connections },
    async change(update: (current: ConnectionConfig[]) => ConnectionConfig[], authorize: () => void) {
      const pending = queue.then(async () => {
        authorize()
        const next = normalizeConnections(update(state.connections))
        const revision = randomUUID()
        if (!await store.save(state.revision, { revision, value: await seal(next) }, authorize)) {
          state = await read()
          throw new InputError('数据库连接已更新，请刷新后重试', 409)
        }
        state = { revision, connections: next }
      })
      queue = pending.catch(() => undefined)
      return pending
    },
    settled: () => queue,
  }
}
