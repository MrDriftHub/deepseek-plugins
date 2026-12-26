import type { PeerScope } from '@deepseek-ai/dsh-client-connection'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { ConnectionConfig } from '../../contracts/connection.js'
import { DEFAULT_MAX_OUTPUT_BYTES, describeTable, listFunctions, listTables, queryConnection, quoteTable, schemaRowLimit, testConnection } from '../query/execute.js'
import { DatabaseAudit, type AuditSink } from '../audit.js'
import { assertTableAllowed, isReadOnly } from '../query/guard.js'
import { normalizeConnection, publicConnection } from '../settings/connections.js'
import { InputError, objectBody, validateText } from '../settings/validation.js'
import type { PromptSettings } from '../../shared/prompt.js'
import { rejectUntrustedRequest } from './http-guard.js'
import { permission } from '../../shared/permissions.js'

export interface DatabaseAuthorization {
  can(peer: PeerScope, key: string): boolean
}

interface RouteDeps {
  audit?: AuditSink
  getAccess(): DatabaseAuthorization | undefined
  onAccessChanged(listener: () => void): () => void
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
  change(update: (current: ConnectionConfig[]) => ConnectionConfig[], authorize: () => void): Promise<void>
}

class AuthorizationError extends InputError {}

const queryPaths = ['/schema', '/functions', '/describe', '/preview', '/query']

function bindPermissions(deps: RouteDeps, peer: PeerScope | undefined) {
  if (!peer) throw new AuthorizationError('请先登录', 401)
  const can = (key: string) => {
    if (peer.signal.aborted) return false
    const service = deps.getAccess()
    if (!service) throw new AuthorizationError('平台授权服务不可用', 503)
    return service.can(peer, key) === true
  }
  function check(write = false) {
    if (!can(permission.connections)) throw new AuthorizationError('无权查看连接', 403)
    if (write && !deps.allowWrite) throw new AuthorizationError('不允许执行写入', 403)
  }
  return { check }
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
type AccountRoute = Omit<WebRoute, 'handler'> & {
  auth: 'required'
  handler(req: IncomingMessage, res: ServerResponse, peer?: PeerScope): Promise<void>
}

export function dbRoute(deps: RouteDeps): AccountRoute {
  return { kind: 'prefix', path: '/plugins/dsh-db', auth: 'required', handler: (req, res, peer) => handle(deps, req, res, peer) }
}
const routeActions = new Map([
  ['GET /prompt', 'prompt.read'], ['PUT /prompt', 'prompt.update'],
  ['GET /connections', 'connection.list'], ['POST /connections', 'connection.update'],
  ['PATCH /connections/:id', 'connection.update'], ['DELETE /connections/:id', 'connection.delete'],
  ['POST /test', 'connection.test'], ['POST /query', 'query'], ['POST /preview', 'preview'],
  ['POST /schema', 'schema.read'], ['POST /functions', 'schema.read'], ['POST /describe', 'schema.read'],
])

async function handle(deps: RouteDeps, req: IncomingMessage, res: ServerResponse, peer?: PeerScope): Promise<void> {
  let audit: DatabaseAudit | undefined
  let status = 500
  const respond = (code: number, body: unknown) => {
    status = code
    writeJson(res, code, body)
  }
  const allowDangerousWrite = deps.allowDangerousWrite === true
  const maxOutputBytes = Number.isInteger(deps.maxOutputBytes) && (deps.maxOutputBytes as number) >= 1
    ? (deps.maxOutputBytes as number)
    : DEFAULT_MAX_OUTPUT_BYTES
  const schemaRows = schemaRowLimit(deps.maxRows)
  const disconnected = new AbortController()
  const revoked = new AbortController()
  let unsubscribe: (() => void) | undefined
  const onClose = () => { if (!res.writableEnded) disconnected.abort() }
  res.on('close', onClose)
  const signal = AbortSignal.any([deps.signal, disconnected.signal, revoked.signal, ...(peer ? [peer.signal] : [])])
  try {
    signal.throwIfAborted()
    const path = new URL(req.url ?? '/', 'http://dsh.internal').pathname.slice('/plugins/dsh-db'.length)
    const method = req.method ?? 'GET'
    const connectionMatch = /^\/connections\/([^/]+)$/.exec(path)
    const operation = method + ' ' + (connectionMatch ? '/connections/:id' : path)
    audit = new DatabaseAudit(deps.audit, routeActions.get(operation) ?? '', { req, source: 'Web', operation })
    if (rejectUntrustedRequest(req, res)) {
      status = 403
      audit.reason = 'untrusted_request'
      return
    }
    const access = bindPermissions(deps, peer)
    let write = false
    let allTables = false
    const checkAccess = () => {
      signal.throwIfAborted()
      access.check(write)
    }
    checkAccess()
    // An unrelated role change must not interrupt this account's database operation.
    if (method === 'POST' && (path === '/test' || queryPaths.includes(path))) {
      unsubscribe = deps.onAccessChanged(() => {
        if (signal.aborted) return
        try { checkAccess() }
        catch (error) {
          revoked.abort(error instanceof AuthorizationError ? error : new AuthorizationError('平台授权服务不可用', 503))
        }
      })
    }
    // 提示词设置：面板读写，落盘后才返回成功
    if (path === '/prompt' && method === 'GET') {
      respond(200, { prompt: deps.prompt.settings, defaults: deps.prompt.defaults }); return
    }
    if (path === '/prompt' && method === 'PUT') {
      const body = await readBody(req)
      const input = objectBody(body.prompt ?? body)
      const patch: Partial<PromptSettings> = {}
      for (const key of ['guide', 'glossary', 'rules'] as const) {
        if (input[key] !== undefined) patch[key] = validateText(input[key])
      }
      if (!Object.keys(patch).length) throw new InputError('请提供提示词')
      audit.changedFields = Object.keys(patch)
      await deps.prompt.change(patch, checkAccess)
      checkAccess()
      respond(200, { ok: true, prompt: deps.prompt.settings }); return
    }
    if (path === '/connections' && method === 'GET') {
      const connections = deps.connections.map(publicConnection)
      audit.count = connections.length
      respond(200, { connections }); return
    }
    if (path === '/connections' && method === 'POST') {
      const body = await readBody(req)
      const create = body.create === true
      if (create) audit.action = 'connection.create'
      const conn = normalizeConnection(body)
      audit.targetId = conn.id
      requireFields(conn)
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
      }, checkAccess)
      checkAccess()
      respond(200, { ok: true }); return
    }
    if (connectionMatch && method === 'PATCH') {
      const id = decodeURIComponent(connectionMatch[1])
      audit.targetId = id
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
      audit.changedFields = Object.keys(patch)
      await deps.change(current => {
        checkAccess()
        const connection = find(current, id)
        return current.map(item => item === connection ? { ...connection, ...patch } : item)
      }, checkAccess)
      checkAccess()
      respond(200, { ok: true, ...patch }); return
    }
    if (connectionMatch && method === 'DELETE') {
      const id = decodeURIComponent(connectionMatch[1])
      audit.targetId = id
      await deps.change(current => { checkAccess(); find(current, id); return current.filter(c => c.id !== id) }, checkAccess)
      checkAccess()
      respond(200, { ok: true }); return
    }
    if (path === '/test' && method === 'POST') {
      const body = await readBody(req)
      checkAccess()
      const conn = normalizeConnection(body)
      audit.targetId = conn.id
      requireFields(conn)
      if (body.password === undefined) {
        const stored = deps.connections.find(c => c.id === conn.id)
        // 仅当目标与已存连接完全一致时才复用密码；否则必须显式提供。
        if (!stored || !sameTarget(stored, conn) || stored.password === undefined) {
          throw new InputError('修改连接目标后必须重新输入密码')
        }
        conn.password = stored.password
      }
      const result = await testConnection(conn, deps.queryTimeoutMs, signal, audit)
      checkAccess()
      respond(200, { ok: true, elapsedMs: result.elapsedMs }); return
    }
    if (queryPaths.includes(path) && method === 'POST') {
      const body = await readBody(req)
      checkAccess()
      if (typeof body.connectionId === 'string') audit.targetId = body.connectionId
      if (path === '/query' && typeof body.sql === 'string') {
        write = !isReadOnly(body.sql)
        audit.query(body.sql, write)
      }
      const conn = find(deps.connections, body.connectionId)
      let result
      if (path === '/schema') {
        allTables = body.all === true
        result = await listTables(conn, deps.queryTimeoutMs, allTables ? undefined : conn.tables, signal, schemaRows, maxOutputBytes, audit)
      } else if (path === '/functions') result = await listFunctions(conn, deps.queryTimeoutMs, signal, schemaRows, maxOutputBytes, {
        schema: typeof body.schema === 'string' ? body.schema : undefined,
        search: typeof body.search === 'string' ? body.search : undefined,
      }, audit)
      else if (path === '/query') {
        if (typeof body.sql !== 'string') throw new InputError('SQL 必须为字符串')
        checkAccess()
        result = await queryConnection(
          conn,
          body.sql,
          deps.queryTimeoutMs,
          deps.maxRows,
          write,
          signal,
          allowDangerousWrite,
          maxOutputBytes,
          audit,
        )
      } else {
        if (typeof body.table !== 'string') throw new InputError('缺少表名')
        assertTableAllowed(body.table, conn.tables)
        result = path === '/describe'
          ? await describeTable(conn, body.table, deps.queryTimeoutMs, signal, schemaRows, maxOutputBytes, audit)
          : await queryConnection(conn, `SELECT * FROM ${quoteTable(body.table)}`, deps.queryTimeoutMs, Math.min(20, deps.maxRows), false, signal, false, maxOutputBytes, audit)
      }
      checkAccess()
      respond(200, { ok: true, ...result }); return
    }
    throw new InputError('接口不存在', 404)
  } catch (cause) {
    const error = revoked.signal.aborted ? revoked.signal.reason : cause
    respond(error instanceof InputError ? error.status : 500, {
      ok: false,
      error: error instanceof Error ? error.message : '请求失败',
      ...(error instanceof AuthorizationError ? { code: 'DB_PERMISSION_REQUIRED' } : {}),
    })
  } finally {
    unsubscribe?.()
    res.off('close', onClose)
    audit?.finish(disconnected.signal.aborted ? 499 : status)
  }
}
