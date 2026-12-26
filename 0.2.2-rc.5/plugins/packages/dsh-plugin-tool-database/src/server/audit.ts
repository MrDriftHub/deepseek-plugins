import type { IncomingMessage } from 'node:http'
import type { QueryResult } from './query/execute.js'

export type AuditSink = (event: object) => void | Promise<void>

interface AuditContext {
  operation: string
  source: 'Web' | 'Tool'
  req?: IncomingMessage
  actorId?: string
  sessionId?: string
  callId?: string
  rootCallId?: string
  toolToken?: symbol
  hideToolOutput?: boolean
}

const secret = /password|passwd|passphrase|identified\s+by|\bpwd\b|secret|(?:access|refresh|auth|session|api)[_-]?token|\btoken\b|authorization|bearer\s|cookie|credential|api[_ -]?key|private[_ -]?key|:\/\/[^/\s]*@|\b(?:sk-|gh[pousr]_|github_pat_|AKIA)[\w.-]{8,}|eyJ[\w-]+\.[\w-]+\.|密码|口令|密钥|令牌/i
const accountSql = /\b(?:create|alter|drop|set)\s+(?:user|role|group|session\s+authorization)\b|\b(?:pg_authid|pg_shadow|pg_user|user_accounts?|user_sessions?)\b/i
const privateColumn = /^(?:__proto__|prototype|constructor|dsn|sslca|connection_string|session[_-]?id|access[_-]?key|passphrase|signature|psk|auth|access[_-]?token)$/i
const hidden = '[redacted]'

// 保留返回值的列顺序及重复列名。查询已经施加业务行数、字节和单元格限制。
function resultData(result: QueryResult) {
  const { columns } = result
  const sensitive = columns.map(name => secret.test(name) || privateColumn.test(name))
  let redacted = sensitive.some(Boolean)
  const rows = result.rows.map(row => row.map((value, i) => {
    if (value === null) return null
    if (!sensitive[i] && !secret.test(value)) return value
    redacted = true
    return hidden
  }))
  // output 是同一批结果的文本表示，存在受保护的单元格时不能通过它绕过隐藏。
  return { columns, rows, redacted, output: redacted ? undefined : result.output }
}

/** 每个数据库操作独立记录，只有实际向驱动提交业务语句时才标记 submitted。 */
export class DatabaseAudit {
  private readonly start = performance.now()
  private result?: QueryResult
  private affectedRows?: number
  sql?: string
  private driverSql: string[] = []
  private submitted = false
  private error?: { code: string; message: string; position?: number }
  reason?: string
  targetId?: string
  count?: number
  changedFields?: string[]
  parameters?: { maxRows: number; readOnly: boolean; timeoutMs: number; maxOutputBytes: number; pinSearchPath: boolean }
  private statementIndex = 1

  constructor(private sink: AuditSink | undefined, public action: string, private context: AuditContext) {}

  query(sql: string, write: boolean) {
    this.sql = sql
    this.action = write ? 'query.write' : 'query.read'
  }

  command(text: string, business: boolean) {
    this.driverSql.push(text)
    if (business) this.submitted = true
  }

  driverError(error: Error & { code?: string; position?: string }, host?: string, password?: string) {
    const code = error.code && /^[A-Z0-9_]{2,40}$/.test(error.code) ? error.code : this.submitted ? 'DB_QUERY_FAILED' : 'DB_CONNECTION_FAILED'
    this.reason = code
    // 仅采集 SQL 语法、约束等错误的首行，不传递连接失败原文、堆栈或 PostgreSQL detail。
    const line = error.message?.split(/[\r\n]/, 1)[0]?.slice(0, 512)
    const safe = this.submitted && /^(?:22|23|42|40)[A-Z0-9]{3}$/.test(code) &&
      line && !secret.test(line) && !(host && line.includes(host)) && !(password && line.includes(password))
    const position = Number(error.position)
    this.error = {
      code, message: safe ? line : this.submitted ? '数据库执行失败' : '数据库连接或事务初始化失败',
      ...(Number.isSafeInteger(position) && position > 0 ? { position } : {}),
    }
  }

  preview() {
    const child = new DatabaseAudit(this.sink, 'preview', this.context)
    child.targetId = this.targetId
    child.statementIndex = 2
    return child
  }

  // 连接工具对模型只公开连接标识、目标和可访问表。连接配置本身不进入审计。
  checkConnectionOutput(connections: { id: string; target: string; tables: string }[]) {
    this.context.hideToolOutput = connections.some(c => secret.test(c.id) || secret.test(c.target) || c.target.includes('@') || secret.test(c.tables))
  }

  checkChartTitle(title: string) {
    if (secret.test(title)) this.context.hideToolOutput = true
  }

  completed(result: QueryResult, affectedRows?: number) {
    this.result = result
    this.affectedRows = affectedRows
    this.count = affectedRows ?? result.rowCount
  }

  finish(status: number) {
    if (!this.sink || !this.action) return
    try {
      const { operation, source, req, actorId, sessionId, callId, rootCallId, toolToken } = this.context
      const durationMs = Math.round(performance.now() - this.start)
      const outcome = status === 401 || status === 403 || this.reason === 'policy_denied' ? 'deny' : status >= 400 ? 'failure' : 'success'
      const sql = this.sql && (secret.test(this.sql) || accountSql.test(this.sql)) ? hidden : this.sql
      const targetId = this.targetId && /^[\w.-]{1,64}$/.test(this.targetId) ? this.targetId : undefined
      const result = this.result
      const data = result && sql !== hidden && outcome === 'success' ? resultData(result) : undefined
      const error = sql === hidden && this.error ? { ...this.error, message: hidden } : this.error
      const responseData = {
        error,
        status, outcome, count: this.count, reason: this.reason,
        ...(sql !== undefined && { submitted: this.submitted, completed: !!result }),
        ...(result && {
          rowCount: result.rowCount, affectedRows: this.affectedRows, elapsedMs: result.elapsedMs,
          truncated: result.truncated, truncatedBytes: result.truncatedBytes,
          ...data,
        }),
      }
      // 主查询与附加样例共用执行上下文。任一结果敏感时，组合后的工具文本也必须隐藏。
      if (source === 'Tool' && (outcome !== 'success' || sql === hidden || data?.redacted)) {
        this.context.hideToolOutput = true
      }
      const pending = this.sink({
        // 令牌只供本进程的 tools/result 关联，绝不作为持久化字段。
        ...(source === 'Tool' && { toolToken, hideToolOutput: this.context.hideToolOutput === true }),
        req, source, actorId, actorType: source === 'Tool' ? 'agent' : undefined,
        action: 'database.' + this.action, targetType: targetId ? 'connection' : 'database', targetId,
        // Keep the driver code in error/details when the end reason is a timeout or cancellation.
        origin: 'database', code: this.reason === 'timeout' ? 'TIMEOUT' : this.reason === 'cancelled'
          ? 'CANCELLED' : error?.code ?? this.reason,
        status, outcome, durationMs, sql, error,
        requestData: {
          operation, connectionId: targetId, changedFields: this.changedFields, ...this.parameters,
          ...(sql !== undefined && { statementIndex: this.statementIndex, driverSql: sql === hidden ? [] : this.driverSql }),
        },
        responseData,
        details: { operation, sessionId, callId, rootCallId, code: error?.code, count: this.count, durationMs, reason: this.reason, changedFields: this.changedFields },
      })
      if (pending && typeof pending.catch === 'function') void pending.catch(() => {})
    } catch { /* 审计服务不可用不能改变数据库操作的结果。 */ }
  }
}
