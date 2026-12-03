/**
 * SQL 相关的纯文本辅助：从语句里取出引用的表，用于在查询报错时补一句「可用列」。
 *
 * 为什么需要：`column "quarter" does not exist` 这种报错不带上下文，模型只能再
 * describe 一遍表、或者换个列名再试 —— 每多一轮就是一次完整的模型往返。
 * 把已知列名直接附在错误后面，下一轮就能改对。
 * @module dsh-db/sql-hints
 */

/** 从一个表标识里拆出 schema 与表名（无 schema 时默认 public）。 */
export function tableParts(spec: string): [string, string] {
  const dot = spec.indexOf('.')
  return dot < 0 ? ['public', spec] : [spec.slice(0, dot), spec.slice(dot + 1)]
}

/** 去掉 SQL 里的注释与字符串字面量，避免把字面量里的 from 当成表引用。 */
function stripLiterals(sql: string): string {
  return sql
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:[^']|'')*'/g, "''")
    .replace(/"(?:[^"]|"")*"/g, '""')
}

/**
 * 取出语句中 FROM / JOIN 引用的表（去重，保持出现顺序）。
 * @param sql - 单条 PostgreSQL 语句。
 * @returns 形如 `public.profession_one` 的表标识。
 */
export function referencedTables(sql: string): string[] {
  const text = stripLiterals(sql)
  const found: string[] = []
  const re = /\b(?:from|join)\s+([a-zA-Z_][\w$]*(?:\.[a-zA-Z_][\w$]*)?)/gi
  let match: RegExpExecArray | null
  while ((match = re.exec(text)) !== null) {
    const name = match[1]!
    if (/^(select|values|lateral)$/i.test(name)) continue
    const [schema, table] = tableParts(name)
    const key = `${schema}.${table}`
    if (!found.includes(key)) found.push(key)
  }
  return found
}

/**
 * 为一次失败的查询生成「可用列」提示。
 * @param sql - 失败的那条语句。
 * @param columnsOf - 按 `schema.table` 查已知列名；未缓存时返回 undefined。
 * @param maxTables - 最多提示几张表，默认 2。
 * @param maxColumns - 每张表最多列几个字段，默认 14。
 * @returns 可直接追加到报错信息后的文本；无可用信息时为空串。
 */
export function availableColumnsHint(
  sql: string,
  columnsOf: (table: string) => readonly string[] | undefined,
  maxTables = 2,
  maxColumns = 14,
): string {
  const lines: string[] = []
  for (const table of referencedTables(sql).slice(0, maxTables)) {
    const columns = columnsOf(table)
    if (columns === undefined || columns.length === 0) continue
    const shown = columns.slice(0, maxColumns)
    const more = columns.length > shown.length ? ` …（共 ${columns.length} 列）` : ''
    lines.push(`- ${table}: ${shown.join(', ')}${more}`)
  }
  if (lines.length === 0) return ''
  return `\n\n该语句引用表的已知列（来自本会话此前 db_schema）：\n${lines.join('\n')}\n改列名后重试，或先 db_schema 查看完整结构。`
}
