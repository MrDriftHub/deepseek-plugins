import { mkdir, readFile, writeFile, rename, unlink } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { DESCRIPTION_LIMIT, normalizePromptText, PROMPT_TEXT_LIMIT, type ConnectionPrompt } from './prompt.js'
import { isValidTableName } from './guard.js'

export type SslMode = 'disable' | 'require' | 'verify-full'
const SSL_MODES: readonly SslMode[] = ['disable', 'require', 'verify-full']

export interface ConnectionConfig extends Partial<ConnectionPrompt> {
  id: string
  host?: string
  port?: number
  user?: string
  database?: string
  password?: string
  /** TLS 模式；缺省等价于 disable，兼容旧连接文件。 */
  sslMode?: SslMode
  /** verify-full 时用于校验服务端的 CA 证书（PEM 文本）。 */
  sslCa?: string
  tables?: string[]
  enabled?: boolean
}

export class InputError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}

export function objectBody(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new InputError('请求必须是 JSON 对象')
  return value as Record<string, unknown>
}

export function validateText(value: unknown, limit = PROMPT_TEXT_LIMIT): string {
  if (typeof value !== 'string' || value.includes('\0') || value.length > limit) {
    throw new InputError(`提示词必须为不超过 ${limit} 字的文本`)
  }
  return normalizePromptText(value, limit)
}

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
  // 未知字段（旧版本或前端附带的 hasPassword 等）被忽略，连接文件保持向前兼容。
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

export function connectionFile(explicit = ''): string {
  return resolve(explicit || join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'storages', 'dsh-db-connections.json'))
}

/** 每个插件实例一把串行写锁；只有原子落盘成功后才发布到内存。 */
export async function openConnections(file: string, initial: unknown) {
  let connections = normalizeConnections(initial)
  try { connections = normalizeConnections(JSON.parse(await readFile(file, 'utf8'))) }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
  let queue: Promise<unknown> = Promise.resolve()
  return {
    get connections() { return connections },
    async change(update: (current: ConnectionConfig[]) => ConnectionConfig[]) {
      const pending = queue.then(async () => {
        const next = normalizeConnections(update(connections))
        await mkdir(dirname(file), { recursive: true, mode: 0o700 })
        const temp = `${file}.${randomUUID()}.tmp`
        try {
          await writeFile(temp, JSON.stringify(next, null, 2), { mode: 0o600, flag: 'wx' })
          await rename(temp, file)
        } catch (error) {
          try { await unlink(temp) } catch (cleanup) { if ((cleanup as NodeJS.ErrnoException).code !== 'ENOENT') throw new AggregateError([error, cleanup], '保存连接及清理临时文件失败') }
          throw error
        }
        connections = next
      })
      queue = pending.catch(() => undefined) // Caller receives failure; later writes remain usable.
      await pending
    },
    settled: () => queue,
  }
}
