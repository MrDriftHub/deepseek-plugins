/** 保守的 SQL 分词。库内权限仍由数据库账号决定。 */
interface Token { value: string; kind: 'word' | 'quoted' | 'literal' | 'symbol'; offset?: number }
export function sqlTokens(sql: string): Token[] {
  const tokens: Token[] = []
  let i = 0
  while (i < sql.length) {
    const rest = sql.slice(i), ch = sql[i]
    if (/\s/.test(ch)) { i++; continue }
    if (rest.startsWith('--')) { const end = sql.indexOf('\n', i); i = end < 0 ? sql.length : end; continue }
    if (rest.startsWith('/*')) {
      i += 2; let depth = 1
      while (i < sql.length && depth) {
        if (sql.slice(i, i + 2) === '/*') { depth++; i += 2 }
        else if (sql.slice(i, i + 2) === '*/') { depth--; i += 2 }
        else i++
      }
      if (depth) throw new Error('未闭合的 SQL 注释')
      continue
    }
    const dollar = /^(\$(?:[A-Za-z_][\w]*)?\$)/.exec(rest)
    if (dollar) {
      const end = sql.indexOf(dollar[1], i + dollar[1].length)
      if (end < 0) throw new Error('未闭合的 SQL 字符串')
      tokens.push({ value: '', kind: 'literal' }); i = end + dollar[1].length; continue
    }
    if (ch === "'" || ch === '"') {
      const quote = ch; let value = ''; let closed = false; i++
      while (i < sql.length) {
        if (sql[i] === quote) {
          if (sql[i + 1] === quote) { value += quote; i += 2; continue }
          i++; closed = true; break
        }
        // 反斜杠转义依赖服务器配置，拒绝以免误解析。
        if (quote === "'" && sql[i] === '\\') throw new Error('请使用标准 SQL 字符串，字符串内不支持反斜杠转义')
        value += sql[i++]
      }
      if (!closed) throw new Error('未闭合的 SQL 引号')
      tokens.push({ value, kind: quote === '"' ? 'quoted' : 'literal' }); continue
    }
    const word = /^[\p{L}_][\p{L}\p{N}_$]*/u.exec(rest)
    if (word) { tokens.push({ value: word[0].toLowerCase(), kind: 'word' }); i += word[0].length; continue }
    tokens.push({ value: ch, kind: 'symbol', offset: i }); i++
  }
  return tokens
}

export function singleStatement(sql: string): string {
  const tokens = sqlTokens(sql)
  const semis = tokens.filter(t => t.kind === 'symbol' && t.value === ';')
  if (semis.length > 1 || (semis.length === 1 && tokens.at(-1)?.value !== ';')) throw new Error('每次只能执行一条 SQL')
  if (!tokens.length || (tokens.length === 1 && semis.length)) throw new Error('SQL 不能为空')
  // 用 token 偏移定位分号，避免尾注释里的 ';' 被当成下一条语句。
  if (semis.length) {
    const offset = semis[0].offset!
    return sql.slice(0, offset) + '\n' + sql.slice(offset + 1)
  }
  return sql
}

export function assertReadOnly(sql: string): string {
  const tokens = sqlTokens(singleStatement(sql))
  const first = tokens[0]
  if (first.kind !== 'word' || !['select', 'with', 'values', 'show', 'explain'].includes(first.value)) throw new Error('只读模式仅支持 SELECT / WITH / VALUES / SHOW / EXPLAIN')
  const denied = new Set(['insert', 'update', 'delete', 'drop', 'alter', 'truncate', 'create', 'grant', 'revoke', 'copy', 'call', 'do', 'into', 'merge', 'set', 'reset'])
  for (const token of tokens) if (token.kind === 'word' && denied.has(token.value)) throw new Error(`只读模式不允许 ${token.value.toUpperCase()}`)
  return first.value.toUpperCase()
}
export function isReadOnly(sql: string): boolean { try { assertReadOnly(sql); return true } catch { return false } }

/**
 * 写模式下默认只放行 DML。
 *
 * `allowWrite` 打开后旧实现会执行任意单条语句，等于把 DDL / 文件导出 / 权限变更
 * （`COPY ... TO PROGRAM`、`DO`、`SET ROLE` 等）一并交给模型。这里按首关键字
 * 做白名单：INSERT / UPDATE / DELETE / MERGE 及其 `EXPLAIN [ANALYZE]` 前缀。
 * 需要执行 DDL 或其他高危语句时必须显式配置 `allowDangerousWrite: true`。
 */
const SAFE_WRITE_VERBS = new Set(['insert', 'update', 'delete', 'merge'])

/** 取语句真正的首关键字；`EXPLAIN (ANALYZE) ...` 会跳过修饰项。 */
function writeVerb(tokens: Token[]): string | undefined {
  let i = 0
  if (tokens[0]?.kind === 'word' && tokens[0].value === 'explain') {
    i = 1
    while (i < tokens.length) {
      const token = tokens[i]!
      if (token.kind === 'symbol' && token.value === '(') {
        let depth = 0
        do {
          const inner = tokens[i]!
          if (inner.kind === 'symbol' && inner.value === '(') depth++
          else if (inner.kind === 'symbol' && inner.value === ')') depth--
          i++
        } while (i < tokens.length && depth > 0)
        continue
      }
      if (token.kind === 'word' && ['analyze', 'analyse', 'verbose'].includes(token.value)) { i++; continue }
      break
    }
  }
  return tokens[i]?.kind === 'word' ? tokens[i]!.value : undefined
}

export function assertSafeWrite(sql: string): void {
  const verb = writeVerb(sqlTokens(singleStatement(sql)))
  if (verb !== undefined && SAFE_WRITE_VERBS.has(verb)) return
  throw new Error(
    `写模式默认仅允许 INSERT / UPDATE / DELETE / MERGE；` +
    `${verb === undefined ? '该语句' : verb.toUpperCase()} 属于高危写操作，` +
    `需在插件配置中显式开启 allowDangerousWrite`,
  )
}

export function isValidTableName(table: string): boolean {
  if (typeof table !== 'string' || !table.trim()) return false
  const trimmed = table.trim()
  if (/[\x00-\x1f\x7f;'"\\]/.test(trimmed)) return false
  if (trimmed.includes('--') || trimmed.includes('/*') || trimmed.includes('*/')) return false
  const idx = trimmed.indexOf('.')
  const schema = idx >= 0 ? trimmed.slice(0, idx).trim() : 'public'
  const name = idx >= 0 ? trimmed.slice(idx + 1).trim() : trimmed
  if (!schema || !name) return false
  if (/[\s;'"\\/()=,]/.test(schema) || /[\s;'"\\/()=,]/.test(name)) return false
  return true
}

export function tableParts(table: string): [string, string] {
  if (!isValidTableName(table)) throw new Error('表名必须为 table 或 schema.table')
  const trimmed = table.trim()
  const idx = trimmed.indexOf('.')
  return idx >= 0 ? [trimmed.slice(0, idx).trim(), trimmed.slice(idx + 1).trim()] : ['public', trimmed]
}
export function assertTableAllowed(table: string, allowed?: readonly string[]): void {
  if (!allowed?.length) return
  const full = tableParts(table).join('.')
  if (!allowed.some(t => tableParts(t).join('.') === full)) throw new Error(`表未放行: ${full}`)
}

function skipBalanced(tokens: Token[], start: number): number {
  let depth = 0, i = start
  do {
    const token = tokens[i]
    if (token?.kind === 'symbol' && token.value === '(') depth++
    else if (token?.kind === 'symbol' && token.value === ')') depth--
    i++
  } while (i < tokens.length && depth > 0)
  return i
}

/**
 * 收集 CTE 别名，避免把 FROM <cte> 当成物理表。
 * CTE 体内的表仍走白名单。
 */
function extractCteNames(tokens: Token[]): Set<string> {
  const names = new Set<string>()
  let depth = 0
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (token?.kind === 'symbol' && token.value === '(') { depth++; continue }
    if (token?.kind === 'symbol' && token.value === ')') { if (depth > 0) depth--; continue }
    // 只认顶层 CTE。嵌套 CTE 别名只在子查询内有效。
    if (depth !== 0 || !(token?.kind === 'word' && token.value === 'with')) continue
    let j = i + 1
    if (tokens[j]?.kind === 'word' && tokens[j]!.value === 'recursive') j++
    while (j < tokens.length) {
      const nameToken = tokens[j]
      if (nameToken === undefined || !['word', 'quoted'].includes(nameToken.kind)) break
      j++
      // 可选列清单：WITH name (col, ...) AS (...)
      if (tokens[j]?.kind === 'symbol' && tokens[j]!.value === '(') {
        const after = skipBalanced(tokens, j)
        if (!(tokens[after]?.kind === 'word' && tokens[after]!.value === 'as')) break
        j = after
      }
      if (!(tokens[j]?.kind === 'word' && tokens[j]!.value === 'as')) break
      j++
      if (tokens[j]?.kind === 'word' && tokens[j]!.value === 'not') {
        if (!(tokens[j + 1]?.kind === 'word' && tokens[j + 1]!.value === 'materialized')) break
        j += 2
      } else if (tokens[j]?.kind === 'word' && tokens[j]!.value === 'materialized') {
        j++
      }
      if (!(tokens[j]?.kind === 'symbol' && tokens[j]!.value === '(')) break
      names.add(nameToken.value)
      j = skipBalanced(tokens, j)
      if (!(tokens[j]?.kind === 'symbol' && tokens[j]!.value === ',')) break
      j++
    }
  }
  return names
}

export function extractTableNames(sql: string, ctes: ReadonlySet<string> = new Set()): string[] {
  const tokens = sqlTokens(singleStatement(sql)), names: string[] = []
  const scopes = [false]
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i], depth = scopes.length - 1
    if (t.value === '(' && t.kind === 'symbol') { scopes.push(false); continue }
    if (t.value === ')' && t.kind === 'symbol') { if (scopes.length > 1) scopes.pop(); continue }
    if (t.kind === 'word' && ['where', 'group', 'order', 'having', 'limit', 'offset', 'union', 'except', 'intersect', 'returning'].includes(t.value)) scopes[depth] = false
    if (!(t.kind === 'word' && ['from', 'join'].includes(t.value)) && !(t.value === ',' && t.kind === 'symbol' && scopes[depth])) continue
    scopes[depth] = true
    let next = tokens[++i]
    if (next?.value === '(') { scopes.push(false); continue }
    if (!next || !['word', 'quoted'].includes(next.kind) || ['only', 'lateral'].includes(next.value)) throw new Error('白名单模式无法确认该表引用，请使用明确的 schema.table')
    let name = next.value
    let qualified = false
    if (tokens[i + 1]?.value === '.') {
      i += 2; next = tokens[i]
      if (!next || !['word', 'quoted'].includes(next.kind)) throw new Error('无效表引用')
      name += '.' + next.value
      qualified = true
    }
    if (!qualified && ctes.has(name)) continue
    if (tokens[i + 1]?.value === '(') throw new Error('白名单模式不支持表函数')
    tableParts(name)
    names.push(name)
  }
  return names
}
export function assertTablesAllowed(sql: string, allowed?: readonly string[]): void {
  if (!allowed?.length) return
  const tokens = sqlTokens(sql)
  // `TABLE users` 是 `SELECT * FROM users` 的简写，但 extractTableNames 只认
  // FROM/JOIN，会把它当成无表引用而绕过白名单（例如 `SELECT * FROM (TABLE secrets) x`）。
  // 受限连接直接拒绝该语法，要求使用明确的 FROM。
  if (tokens.some(t => t.kind === 'word' && t.value === 'table')) throw new Error('白名单模式不支持 TABLE 语法，请使用 SELECT ... FROM')
  // 受限连接只跑只读查询，不推断写语句的目标表。
  assertReadOnly(sql)
  for (const table of extractTableNames(sql, extractCteNames(tokens))) assertTableAllowed(table, allowed)
}
