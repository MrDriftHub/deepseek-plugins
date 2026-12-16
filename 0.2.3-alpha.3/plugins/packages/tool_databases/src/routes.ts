import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { DEFAULT_MAX_OUTPUT_BYTES, describeTable, listFunctions, listTables, queryConnection, quoteTable, schemaRowLimit, testConnection } from './execute.js'
import { assertTableAllowed } from './guard.js'
import { InputError, normalizeConnection, objectBody, publicConnection, validateText, type ConnectionConfig } from './connections.js'
import type { PromptSettings } from './prompt.js'
import { rejectUntrustedRequest } from './http-guard.js'

type ManagementCapability = 'platform.settings.read' | 'platform.settings.write'

/** The platform's userAuth service resolves the browser session and its current permissions. */
export interface DatabaseAuthorization {
  resolveManagementRequest(request: IncomingMessage): { session: { id: string }; user: { id: string } } | undefined
  authorizeSession(sessionId: string, capability: ManagementCapability): {
    user: { id: string }
    authorization: { role: string }
  } | undefined
}

interface RouteDeps {
  getAuth(): DatabaseAuthorization | undefined
  connections: ConnectionConfig[]
  /** 人工维护的提示词设置（读写同一存储）。 */
  prompt: {
    readonly settings: PromptSettings
    readonly defaults: PromptSettings
    change(next: unknown, authorize: () => void): Promise<void>
  }
  queryTimeoutMs: number
  maxRows: number
  allowWrite: boolean
  /** allowWrite 打开时是否仍允许 DDL / COPY / DO / CALL / SET ROLE 等高危语句。 */
  allowDangerousWrite?: boolean
  /** 单次查询文本输出的字节上限。 */
  maxOutputBytes?: number
  signal: AbortSignal
  change(update: (current: ConnectionConfig[]) => ConnectionConfig[]): Promise<void>
}

class AuthorizationError extends InputError {}

function bindAdministrator(deps: RouteDeps, req: IncomingMessage, capability: ManagementCapability): () => void {
  const auth = deps.getAuth()
  if (!auth) throw new AuthorizationError('平台授权服务不可用', 503)
  let identity: ReturnType<DatabaseAuthorization['resolveManagementRequest']>
  try {
    identity = auth.resolveManagementRequest(req)
  } catch {
    throw new AuthorizationError('无法验证当前会话', 403)
  }
  if (!identity) throw new AuthorizationError('请先登录', 401)
  const { session: { id: sessionId }, user: { id: userId } } = identity
  return () => {
    let current: ReturnType<DatabaseAuthorization['authorizeSession']>
    try {
      current = deps.getAuth()?.authorizeSession(sessionId, capability)
    } catch {
      throw new AuthorizationError('平台授权服务不可用', 503)
    }
    if (current?.user.id !== userId || current.authorization.role !== 'admin') {
      throw new AuthorizationError('仅管理员可管理数据库', 403)
    }
  }
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []; let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 1024 * 1024) throw new InputError('请求超过 1 MiB', 413)
    chunks.push(Buffer.from(chunk))
  }
  let value: unknown
  try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { throw new InputError('无效 JSON') }
  return objectBody(value)
}
function writeJson(res: ServerResponse, status: number, value: unknown): void {
  if (res.destroyed) return
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify(value))
}
function find(connections: ConnectionConfig[], id: unknown): ConnectionConfig {
  const conn = connections.find(c => c.id === id)
  if (!conn) throw new InputError('连接不存在', 404)
  return conn
}
function requireFields(conn: ConnectionConfig) {
  for (const key of ['host', 'user', 'database'] as const) if (!conn[key]) throw new InputError(`${key} 不能为空`)
}
/** 连接目标是否完全一致；只有目标没变时才允许沿用已保存密码。 */
function sameTarget(a: ConnectionConfig, b: ConnectionConfig): boolean {
  // 端口缺省即 5432；显式 5432 与省略视为同一目标，避免误伤正常编辑。
  return a.host === b.host && (a.port ?? 5432) === (b.port ?? 5432) && a.user === b.user && a.database === b.database
}
export function dbRoute(deps: RouteDeps): WebRoute {
  return { kind: 'prefix', path: '/plugins/dsh-db', handler: (req, res) => handle(deps, req as IncomingMessage, res as ServerResponse) }
}
async function handle(deps: RouteDeps, req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (rejectUntrustedRequest(req, res)) return
  const allowDangerousWrite = deps.allowDangerousWrite === true
  const maxOutputBytes = Number.isInteger(deps.maxOutputBytes) && (deps.maxOutputBytes as number) >= 1
    ? (deps.maxOutputBytes as number)
    : DEFAULT_MAX_OUTPUT_BYTES
  const schemaRows = schemaRowLimit(deps.maxRows)
  const disconnected = new AbortController()
  const onClose = () => { if (!res.writableEnded) disconnected.abort() }
  res.on('close', onClose)
  const signal = AbortSignal.any([deps.signal, disconnected.signal])
  try {
    signal.throwIfAborted()
    const path = new URL(req.url ?? '/', 'http://dsh.internal').pathname.slice('/plugins/dsh-db'.length)
    const method = req.method ?? 'GET'
    const writes = method === 'PUT' || method === 'PATCH' || method === 'DELETE'
      || (method === 'POST' && (path === '/connections' || path === '/test' || (path === '/query' && deps.allowWrite)))
    const authorize = bindAdministrator(deps, req, writes ? 'platform.settings.write' : 'platform.settings.read')
    const checkAccess = () => { signal.throwIfAborted(); authorize() }
    checkAccess()
    // 提示词设置：面板读写，落盘后才返回成功
    if (path === '/prompt' && method === 'GET') {
      writeJson(res, 200, { prompt: deps.prompt.settings, defaults: deps.prompt.defaults }); return
    }
    if (path === '/prompt' && method === 'PUT') {
      const body = await readBody(req)
      const input = objectBody(body.prompt ?? body)
      const patch: Partial<PromptSettings> = {}
      for (const key of ['guide', 'glossary', 'rules'] as const) {
        if (input[key] !== undefined) patch[key] = validateText(input[key])
      }
      if (!Object.keys(patch).length) throw new InputError('请提供提示词')
      await deps.prompt.change(patch, checkAccess)
      signal.throwIfAborted()
      writeJson(res, 200, { ok: true, prompt: deps.prompt.settings }); return
    }
    if (path === '/connections' && method === 'GET') {
      writeJson(res, 200, { connections: deps.connections.map(publicConnection) }); return
    }
    if (path === '/connections' && method === 'POST') {
      const body = await readBody(req)
      const conn = normalizeConnection(body); requireFields(conn)
      const create = body.create === true
      await deps.change(current => {
        checkAccess()
        const previous = current.find(c => c.id === conn.id)
        if (create && previous) throw new InputError('连接 ID 已存在', 409)
        if (!create && !previous) throw new InputError('连接不存在，请新建连接', 404)
        // 改了 host/port/user/database 却未提供新密码时，不能静默把旧密码
        // 发给新目标（可能被导向攻击者主机）；要求用户重新输入。
        const targetChanged = previous !== undefined && !sameTarget(previous, conn)
        if (previous && targetChanged && conn.password === undefined) {
          throw new InputError('连接目标已修改（host/port/user/database），请重新输入密码')
        }
        const saved = {
          ...conn,
          // 编辑连接参数时保留队列内最新的单库提示词，避免覆盖其他页面刚保存的修改。
          ...(previous && { businessDescription: previous.businessDescription, usageGuide: previous.usageGuide }),
          ...(conn.password === undefined && !targetChanged && previous?.password !== undefined ? { password: previous.password } : {}),
        }
        return previous ? current.map(c => c.id === conn.id ? saved : c) : [...current, saved]
      })
      writeJson(res, 200, { ok: true }); return
    }
    const connectionMatch = /^\/connections\/([^/]+)$/.exec(path)
    if (connectionMatch && method === 'PATCH') {
      const id = decodeURIComponent(connectionMatch[1])
      const body = await readBody(req)
      // 仅支持局部修改这四个字段。连接目标和凭据仍走 POST 的完整校验。
      const patch: Partial<ConnectionConfig> = {}
      if (body.enabled !== undefined) {
        if (typeof body.enabled !== 'boolean') throw new InputError('连接状态必须为布尔值')
        patch.enabled = body.enabled
      }
      const { tables, businessDescription, usageGuide } = normalizeConnection({
        id, tables: body.tables, businessDescription: body.businessDescription, usageGuide: body.usageGuide,
      })
      if (tables !== undefined) patch.tables = tables
      if (businessDescription !== undefined) patch.businessDescription = businessDescription
      if (usageGuide !== undefined) patch.usageGuide = usageGuide
      if (!Object.keys(patch).length) throw new InputError('请提供连接设置')
      await deps.change(current => {
        checkAccess()
        const connection = find(current, id)
        return current.map(item => item === connection ? { ...connection, ...patch } : item)
      })
      checkAccess()
      writeJson(res, 200, { ok: true, ...patch }); return
    }
    if (connectionMatch && method === 'DELETE') {
      const id = decodeURIComponent(connectionMatch[1])
      await deps.change(current => { checkAccess(); find(current, id); return current.filter(c => c.id !== id) })
      writeJson(res, 200, { ok: true }); return
    }
    if (path === '/test' && method === 'POST') {
      const body = await readBody(req)
      checkAccess()
      const conn = normalizeConnection(body)
      requireFields(conn)
      if (body.password === undefined) {
        const stored = deps.connections.find(c => c.id === conn.id)
        // 仅当目标与已存连接完全一致时才复用密码；否则必须显式提供。
        if (!stored || !sameTarget(stored, conn) || stored.password === undefined) {
          throw new InputError('修改连接目标后必须重新输入密码')
        }
        conn.password = stored.password
      }
      const result = await testConnection(conn, deps.queryTimeoutMs, signal)
      checkAccess()
      writeJson(res, 200, { ok: true, elapsedMs: result.elapsedMs }); return
    }
    if (['/schema', '/functions', '/describe', '/preview', '/query'].includes(path) && method === 'POST') {
      const body = await readBody(req)
      checkAccess()
      const conn = find(deps.connections, body.connectionId)
      let result
      if (path === '/schema') result = await listTables(conn, deps.queryTimeoutMs, body.all === true ? undefined : conn.tables, signal, schemaRows, maxOutputBytes)
      else if (path === '/functions') result = await listFunctions(conn, deps.queryTimeoutMs, signal, schemaRows, maxOutputBytes, {
        schema: typeof body.schema === 'string' ? body.schema : undefined,
        search: typeof body.search === 'string' ? body.search : undefined,
      })
      else if (path === '/query') {
        if (typeof body.sql !== 'string') throw new InputError('SQL 必须为字符串')
        result = await queryConnection(
          conn,
          body.sql,
          deps.queryTimeoutMs,
          deps.maxRows,
          deps.allowWrite,
          signal,
          allowDangerousWrite,
          maxOutputBytes,
        )
      } else {
        if (typeof body.table !== 'string') throw new InputError('缺少表名')
        assertTableAllowed(body.table, conn.tables)
        result = path === '/describe'
          ? await describeTable(conn, body.table, deps.queryTimeoutMs, signal, schemaRows, maxOutputBytes)
          : await queryConnection(conn, `SELECT * FROM ${quoteTable(body.table)}`, deps.queryTimeoutMs, Math.min(20, deps.maxRows), false, signal, false, maxOutputBytes)
      }
      checkAccess()
      writeJson(res, 200, { ok: true, ...result }); return
    }
    throw new InputError('接口不存在', 404)
  } catch (error) {
    writeJson(res, error instanceof InputError ? error.status : 500, {
      ok: false,
      error: error instanceof Error ? error.message : '请求失败',
      ...(error instanceof AuthorizationError ? { code: 'DB_ADMIN_REQUIRED' } : {}),
    })
  } finally { res.off('close', onClose) }
}
