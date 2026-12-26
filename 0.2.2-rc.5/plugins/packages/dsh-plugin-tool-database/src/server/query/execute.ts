import type { DatabaseAudit } from '../audit.js'
import pg from 'pg'
import type { ConnectionConfig } from '../../contracts/connection.js'
import { assertReadOnly, assertSafeWrite, assertTablesAllowed, isReadOnly, singleStatement, tableParts } from './guard.js'

const { Client } = pg

const rawTypes = {
  getTypeParser: () => (val: string) => val,
}

export type ConnectionSpec = Omit<ConnectionConfig, 'id' | 'tables'>
export interface QueryResult {
  output: string
  columns: string[]
  rows: (string | null)[][]
  rowCount: number
  elapsedMs: number
  truncated: boolean
  /** 输出按 maxOutputBytes / 单单元格上限截断过。 */
  truncatedBytes: boolean
}

/** 默认输出上限（256 KiB），与 Config.maxOutputBytes 默认值一致。 */
export const DEFAULT_MAX_OUTPUT_BYTES = 262144
/** 单单元格上限：避免一个超大 text/json 单元格独自撑爆上下文。 */
export const MAX_CELL_BYTES = 16384
const TRUNCATION_MARK = '…[truncated]'

const MARK_BYTES = Buffer.byteLength(TRUNCATION_MARK)

/** 按 UTF-8 字节安全截断，不产生半个多字节字符。 */
function truncateUtf8(value: string, maxBytes: number): string {
  if (maxBytes <= 0) return ''
  const buf = Buffer.from(value, 'utf8')
  if (buf.length <= maxBytes) return value
  let end = Math.min(maxBytes, buf.length)
  // 回退到完整字符边界：截断点落在续字节上就继续左移。
  while (end > 0 && (buf[end]! & 0xc0) === 0x80) end--
  return buf.subarray(0, end).toString('utf8')
}

/** pg 的 ssl 配置；缺省 disable 保持旧连接行为。 */
export function pgSslConfig(spec: ConnectionSpec): false | { rejectUnauthorized: boolean; ca?: string } {
  switch (spec.sslMode) {
    case 'require':
      return { rejectUnauthorized: false }
    case 'verify-full':
      return spec.sslCa ? { rejectUnauthorized: true, ca: spec.sslCa } : { rejectUnauthorized: true }
    default:
      return false
  }
}

export interface PgClientLike {
  connect(): Promise<any>
  end(): Promise<any>
  query(queryTextOrConfig: any, values?: any): Promise<any>
}

export let createClient = (spec: ConnectionSpec, timeoutMs: number): PgClientLike => {
  return new Client({
    host: spec.host,
    port: spec.port,
    user: spec.user,
    password: spec.password,
    database: spec.database,
    ssl: pgSslConfig(spec),
    statement_timeout: timeoutMs,
    query_timeout: timeoutMs,
    connectionTimeoutMillis: Math.min(timeoutMs, 10000),
  })
}

export function setClientFactory(factory: typeof createClient): void {
  createClient = factory
}

/** 保留 CSV 解析：列名重复时仍能对齐，并兼容文本结果。 */
export function parseCsv(text: string): (string | null)[][] {
  const records: (string | null)[][] = []
  let row: (string | null)[] = [], cell = '', quoted = false, wasQuoted = false
  const finish = () => { row.push(!wasQuoted && cell === '' ? null : cell); cell = ''; wasQuoted = false }
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') { cell += '"'; i++ }
      else { quoted = !quoted; wasQuoted = true }
    } else if (!quoted && ch === ',') finish()
    else if (!quoted && ch === '\r' && text[i + 1] === '\n') continue
    else if (!quoted && ch === '\n') { finish(); records.push(row); row = [] }
    else cell += ch
  }
  if (quoted) throw new Error('数据库返回了未闭合的 CSV 数据')
  if (cell || row.length || wasQuoted) { finish(); records.push(row) }
  return records
}

function checkPolicy<T>(audit: DatabaseAudit | undefined, check: () => T) {
  try { return check() }
  catch (error) {
    if (audit) audit.reason = 'policy_denied'
    throw error
  }
}

export async function executeSql(
  spec: ConnectionSpec,
  sql: string,
  timeoutMs: number,
  signal?: AbortSignal,
  maxRows = 100,
  readOnly = true,
  /** 受限连接：在只读事务内固定 search_path，避免裸表名落到角色自己的 schema。 */
  pinSearchPath = false,
  maxOutputBytes = DEFAULT_MAX_OUTPUT_BYTES,
  audit?: DatabaseAudit,
): Promise<QueryResult> {
  signal?.throwIfAborted()
  if (!Number.isInteger(maxRows) || maxRows < 1 || maxRows > 10000) throw new Error('无效行数限制')
  if (!Number.isInteger(maxOutputBytes) || maxOutputBytes < 1) throw new Error('无效输出上限')
  if (audit) {
    audit.sql = sql
    audit.parameters = { maxRows, readOnly, timeoutMs, maxOutputBytes, pinSearchPath }
  }
  const statement = singleStatement(sql)
  const first = readOnly ? checkPolicy(audit, () => assertReadOnly(statement)) : ''
  const command = (text: string, business = false) => {
    audit?.command(text, business)
    return text
  }
  const cursor = readOnly && ['SELECT', 'WITH', 'VALUES'].includes(first)

  const client = createClient(spec, timeoutMs)

  const onAbort = () => {
    try {
      const stream = (client as any).connection?.stream
      if (stream && typeof stream.destroy === 'function') stream.destroy()
    } catch {}
    try {
      if (typeof client.end === 'function') client.end().catch(() => {})
    } catch {}
  }

  signal?.addEventListener('abort', onAbort, { once: true })

  let timeoutTimer: NodeJS.Timeout | undefined
  let timedOut = false
  const start = performance.now()
  try {
    const connectPromise = client.connect()
    const connectTimeoutPromise = new Promise<never>((_, reject) => {
      timeoutTimer = setTimeout(() => {
        timedOut = true
        onAbort()
        reject(new Error('查询超时'))
      }, timeoutMs)
    })

    await Promise.race([connectPromise, connectTimeoutPromise])
    signal?.throwIfAborted()

    let res: pg.QueryResult<any>
    if (cursor) {
      await client.query(command('BEGIN READ ONLY'))
      try {
        if (pinSearchPath) await client.query(command('SET LOCAL search_path = pg_catalog, public'))
        await client.query(command(`DECLARE dsh_result NO SCROLL CURSOR FOR ${statement}\n`, true))
        res = await client.query({
          text: command(`FETCH FORWARD ${maxRows + 1} FROM dsh_result`),
          rowMode: 'array',
          types: rawTypes,
        })
      } finally {
        await client.query(command('ROLLBACK')).catch(() => {})
      }
    } else if (readOnly) {
      await client.query(command('BEGIN READ ONLY'))
      try {
        if (pinSearchPath) await client.query(command('SET LOCAL search_path = pg_catalog, public'))
        res = await client.query({
          text: command(statement, true),
          rowMode: 'array',
          types: rawTypes,
        })
      } finally {
        await client.query(command('ROLLBACK')).catch(() => {})
      }
    } else {
      res = await client.query({
        text: command(statement, true),
        rowMode: 'array',
        types: rawTypes,
      })
    }

    const columns = (res.fields || []).map(f => f.name)
    // 单单元格先按固定上限截断（结构化 rows 也一并截断，避免只截 output
    // 时模型上下文仍被一个超大 text / json 单元格撑爆）。
    const cellLimit = Math.max(1, Math.min(MAX_CELL_BYTES, maxOutputBytes - MARK_BYTES))
    let truncatedBytes = false
    const allRows = (res.rows || []).map(row =>
      (Array.isArray(row) ? row : Object.values(row)).map(cell => {
        if (cell === null || cell === undefined) return null
        const text = String(cell)
        if (Buffer.byteLength(text, 'utf8') <= cellLimit) return text
        truncatedBytes = true
        return truncateUtf8(text, cellLimit) + TRUNCATION_MARK
      }),
    )
    const truncated = allRows.length > maxRows
    const rows = allRows.slice(0, maxRows)
    const rowCount = rows.length
    const elapsedMs = Math.round(performance.now() - start)
    let output = columns.length || rows.length
      ? [columns, ...rows].map(row => row.map(cell => (cell === null ? 'NULL' : cell)).join('\t')).join('\n')
      : (res.command ?? 'OK')

    // 整体输出再按字节封顶；标记本身计入预算，保证返回文本不超过配置上限。
    if (Buffer.byteLength(output, 'utf8') > maxOutputBytes) {
      truncatedBytes = true
      const budget = maxOutputBytes - MARK_BYTES
      output = budget > 0 ? truncateUtf8(output, budget) + TRUNCATION_MARK : ''
    }

    const result = {
      columns,
      rows,
      rowCount,
      elapsedMs,
      truncated,
      truncatedBytes,
      output,
    }
    audit?.completed(result, !readOnly && res.rowCount != null ? res.rowCount : undefined)
    return result
  } catch (error) {
    if (audit && signal?.aborted) audit.reason = signal.reason?.name === 'TimeoutError' ? 'timeout' : 'cancelled'
    signal?.throwIfAborted()
    const e = error as Error & { code?: string }
    audit?.driverError(e, spec.host, spec.password)
    if (
      timedOut ||
      e.name === 'AbortError' ||
      e.code === '57014' ||
      e.message?.includes('statement timeout') ||
      e.message?.includes('query_timeout') ||
      e.message?.includes('timeout') ||
      e.message === '查询超时'
    ) {
      if (audit) audit.reason = 'timeout'
      throw new Error('查询超时')
    }
    let detail = e.message?.trim() || '数据库执行失败'
    if (spec.password) detail = detail.split(spec.password).join('[redacted]')
    throw new Error(detail)
  } finally {
    if (timeoutTimer) clearTimeout(timeoutTimer)
    signal?.removeEventListener('abort', onAbort)
    try {
      await client.end().catch(() => {})
    } catch {}
  }
}

function literal(value: string): string { return "'" + value.replace(/'/g, "''") + "'" }
export function quoteTable(table: string): string { return tableParts(table).map(p => '"' + p.replace(/"/g, '""') + '"').join('.') }
export function queryConnection(
  conn: ConnectionConfig,
  sql: string,
  timeout: number,
  maxRows: number,
  allowWrite: boolean,
  signal?: AbortSignal,
  allowDangerousWrite = false,
  maxOutputBytes = DEFAULT_MAX_OUTPUT_BYTES,
  audit?: DatabaseAudit,
) {
  if (audit) audit.sql = sql
  checkPolicy(audit, () => assertTablesAllowed(sql, conn.tables))
  const readOnly = !allowWrite || isReadOnly(sql)
  if (!readOnly && !allowDangerousWrite) checkPolicy(audit, () => assertSafeWrite(sql))
  // 有白名单的连接固定 search_path：裸表名只会在 pg_catalog + public 中解析，
  // 不会落到角色 search_path 里的其它 schema；无白名单连接保持原有行为。
  const pinSearchPath = readOnly && (conn.tables?.length ?? 0) > 0
  return executeSql(conn, sql, timeout, signal, maxRows, readOnly, pinSearchPath, maxOutputBytes, audit)
}

/** `db_schema` 目录查询的行数预算：至少 500，且不超过 executeSql 的 10000 上限。 */
export function schemaRowLimit(maxRows: number): number {
  return Math.min(10000, Math.max(500, Number.isFinite(maxRows) ? Math.trunc(maxRows) : 500))
}
export function listTables(
  spec: ConnectionSpec,
  timeout: number,
  allowed?: readonly string[],
  signal?: AbortSignal,
  maxRows = 500,
  maxOutputBytes = DEFAULT_MAX_OUTPUT_BYTES,
  audit?: DatabaseAudit,
) {
  let sql = "SELECT n.nspname AS table_schema, c.relname AS table_name, " +
    "CASE c.relkind " +
      "WHEN 'r' THEN 'BASE TABLE' " +
      "WHEN 'v' THEN 'VIEW' " +
      "WHEN 'm' THEN 'MATERIALIZED VIEW' " +
      "WHEN 'p' THEN 'PARTITIONED TABLE' " +
      "WHEN 'f' THEN 'FOREIGN TABLE' " +
      "ELSE 'OTHER' " +
    "END AS table_type, " +
    "obj_description(c.oid, 'pg_class') AS table_comment, " +
    // 列数与「有注释的列数」：一次目录查询就能看出这个视图是否自解释，
    // 省得模型为了判断可用性去 describe / 跑画像 SQL
    "(SELECT count(*) FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped) AS column_count, " +
    "(SELECT count(*) FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped " +
      "AND col_description(c.oid, a.attnum) IS NOT NULL) AS commented_columns, " +
    "CASE WHEN c.reltuples < 0 THEN NULL ELSE c.reltuples::bigint END AS row_estimate " +
    "FROM pg_class c " +
    "JOIN pg_namespace n ON n.oid = c.relnamespace " +
    "WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') " +
    "AND c.relkind IN ('r', 'v', 'm', 'p', 'f')"
  if (allowed?.length) sql += ' AND (' + allowed.map(t => { const [schema, table] = tableParts(t); return '(n.nspname = ' + literal(schema) + ' AND c.relname = ' + literal(table) + ')' }).join(' OR ') + ')'
  return executeSql(spec, sql + ' ORDER BY n.nspname, c.relname', timeout, signal, maxRows, true, false, maxOutputBytes, audit)
}
/** 函数目录筛选：Schema 精确匹配，搜索词同时匹配限定名与注释。 */
export interface FunctionFilter {
  schema?: string
  search?: string
}

/**
 * 列出当前账号可见的函数 / 存储过程 / 聚合函数 / 窗口函数。
 *
 * 这是只读目录，不参与表白名单：函数调用权限由数据库账号决定。
 * 触发器函数只能由触发器调用，不进入可调用目录。
 */
export function listFunctions(
  spec: ConnectionSpec,
  timeout: number,
  signal?: AbortSignal,
  maxRows = 500,
  maxOutputBytes = DEFAULT_MAX_OUTPUT_BYTES,
  filter: FunctionFilter = {},
  audit?: DatabaseAudit,
) {
  let sql = "SELECT n.nspname AS function_schema, p.proname AS function_name, " +
    "CASE p.prokind " +
      "WHEN 'f' THEN 'FUNCTION' " +
      "WHEN 'p' THEN 'PROCEDURE' " +
      "WHEN 'a' THEN 'AGGREGATE' " +
      "WHEN 'w' THEN 'WINDOW' " +
      "ELSE 'OTHER' " +
    "END AS function_kind, " +
    "l.lanname AS language, " +
    "pg_get_function_arguments(p.oid) AS arguments, " +
    "CASE WHEN p.prokind = 'p' THEN NULL ELSE pg_get_function_result(p.oid) END AS returns, " +
    "obj_description(p.oid, 'pg_proc') AS function_comment " +
    "FROM pg_proc p " +
    "JOIN pg_namespace n ON n.oid = p.pronamespace " +
    "JOIN pg_language l ON l.oid = p.prolang " +
    "WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') " +
    "AND p.prokind IN ('f', 'p', 'a', 'w') " +
    "AND has_function_privilege(p.oid, 'EXECUTE') " +
    "AND p.prorettype NOT IN ('pg_catalog.trigger'::pg_catalog.regtype, 'pg_catalog.event_trigger'::pg_catalog.regtype)"
  const schema = filter.schema?.trim()
  if (schema) sql += ' AND n.nspname = ' + literal(schema)
  const search = filter.search?.trim()
  if (search) {
    const pattern = literal(search)
    sql += " AND (strpos(lower(n.nspname || '.' || p.proname), lower(" + pattern + ")) > 0" +
      " OR strpos(lower(COALESCE(obj_description(p.oid, 'pg_proc'), '')), lower(" + pattern + ")) > 0)"
  }
  return executeSql(spec, sql + ' ORDER BY n.nspname, p.proname, pg_get_function_identity_arguments(p.oid)', timeout, signal, maxRows, true, false, maxOutputBytes, audit)
}
export function describeTable(
  spec: ConnectionSpec,
  table: string,
  timeout: number,
  signal?: AbortSignal,
  maxRows = 500,
  maxOutputBytes = DEFAULT_MAX_OUTPUT_BYTES,
  audit?: DatabaseAudit,
) {
  const [schema, name] = tableParts(table)
  const sql = "SELECT a.attname AS column_name, format_type(a.atttypid, a.atttypmod) AS data_type, " +
    "CASE WHEN a.attnotnull THEN 'NO' ELSE 'YES' END AS is_nullable, pg_get_expr(d.adbin, d.adrelid) AS column_default, " +
    "col_description(c.oid, a.attnum) AS column_comment " +
    "FROM pg_attribute a " +
    "JOIN pg_class c ON c.oid = a.attrelid " +
    "JOIN pg_namespace n ON n.oid = c.relnamespace " +
    "LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum " +
    "WHERE n.nspname = " + literal(schema) + " AND c.relname = " + literal(name) + " AND a.attnum > 0 AND NOT a.attisdropped " +
    "ORDER BY a.attnum"
  return executeSql(spec, sql, timeout, signal, maxRows, true, false, maxOutputBytes, audit)
}
/**
 * 一次查询多张表的字段结构。
 *
 * 逐个 describe 是往返次数的主要来源：模型要摸 8–9 张视图就得问 8–9 次。
 * @param spec - 连接信息。
 * @param tables - 表标识列表，支持 `schema.table`。
 * @param timeout - 语句超时（毫秒）。
 * @param signal - 取消信号。
 * @returns 结果行，前两列为 `table_schema` / `table_name`。
 */
export function describeTables(
  spec: ConnectionSpec,
  tables: readonly string[],
  timeout: number,
  signal?: AbortSignal,
  maxRows = 500,
  maxOutputBytes = DEFAULT_MAX_OUTPUT_BYTES,
  audit?: DatabaseAudit,
) {
  const cond = tables.map(table => {
    const [schema, name] = tableParts(table)
    return '(n.nspname = ' + literal(schema) + ' AND c.relname = ' + literal(name) + ')'
  }).join(' OR ')
  const sql = "SELECT n.nspname AS table_schema, c.relname AS table_name, a.attname AS column_name, " +
    "format_type(a.atttypid, a.atttypmod) AS data_type, " +
    "CASE WHEN a.attnotnull THEN 'NO' ELSE 'YES' END AS is_nullable, pg_get_expr(d.adbin, d.adrelid) AS column_default, " +
    "col_description(c.oid, a.attnum) AS column_comment " +
    "FROM pg_attribute a " +
    "JOIN pg_class c ON c.oid = a.attrelid " +
    "JOIN pg_namespace n ON n.oid = c.relnamespace " +
    "LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum " +
    "WHERE (" + cond + ") AND a.attnum > 0 AND NOT a.attisdropped " +
    "ORDER BY c.relname, a.attnum"
  return executeSql(spec, sql, timeout, signal, maxRows, true, false, maxOutputBytes, audit)
}
export function testConnection(spec: ConnectionSpec, timeout: number, signal?: AbortSignal, audit?: DatabaseAudit) {
  return executeSql(spec, 'SELECT 1', timeout, signal, 1, true, false, DEFAULT_MAX_OUTPUT_BYTES, audit)
}
