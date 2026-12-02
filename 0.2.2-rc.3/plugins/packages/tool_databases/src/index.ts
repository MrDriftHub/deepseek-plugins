import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'
import { DbError } from './error.js'
import { assertTableAllowed } from './guard.js'
import {
  DEFAULT_MAX_OUTPUT_BYTES,
  describeTable,
  describeTables,
  listFunctions,
  listTables,
  queryConnection,
  quoteTable,
  schemaRowLimit,
  testConnection,
} from './execute.js'
import { availableColumnsHint } from './sql-hints.js'
import { promptLines } from './prompt.js'
import { openPromptSettings, promptFile } from './prompt-store.js'
import { connectionFile, openConnections, type ConnectionConfig } from './connections.js'
import { dbRoute, type DatabaseAuthorization } from './routes.js'
import { buildChartOptionFromQueryResult, sanitizeLosslessJson, type ChartType } from './chart.js'
import { CHART_TYPE, FONT_SANS, getChartColors } from './chart-tokens.js'
export type { ConnectionConfig } from './connections.js'

export const name = 'tool_databases'
export const inject = ['tools', 'webServer', 'systemPrompt']
export interface Config {
  connections: ConnectionConfig[]
  connectionsFile: string
  maxRows: number
  queryTimeoutMs: number
  allowWrite: boolean
  /** allowWrite 打开时是否仍允许 DDL / COPY / DO / CALL / GRANT 等高危写语句。 */
  allowDangerousWrite: boolean
  /** 单次查询文本输出的字节上限（含单单元格截断标记）。 */
  maxOutputBytes: number
  /** 业务口径（初始值；面板保存后以文件为准）。 */
  promptGlossary: string
  /** 回答要求（初始值）。 */
  promptRules: string
  /** 提示词文件路径；空值使用默认位置。 */
  promptFile: string
}
export const Config: Schema<Config> = Schema.object({
  connections: Schema.array(Schema.any()).default([]),
  connectionsFile: Schema.string().default(''),
  maxRows: Schema.number().min(1).max(10000).default(100),
  queryTimeoutMs: Schema.number().min(1000).max(300000).default(30000),
  allowWrite: Schema.boolean().default(false),
  allowDangerousWrite: Schema.boolean().default(false),
  maxOutputBytes: Schema.number().min(1024).max(16 * 1024 * 1024).default(DEFAULT_MAX_OUTPUT_BYTES),
  promptGlossary: Schema.string().default(''),
  promptRules: Schema.string().default(''),
  promptFile: Schema.string().default(''),
})
const resultSchema = {
  type: 'object', additionalProperties: false,
  properties: {
    output: { type: 'string', required: true },
    columns: { type: 'array', required: true, items: { type: 'string' } },
    rows: { type: 'array', required: true, items: { type: 'array', items: { oneOf: [{ type: 'string' }, { type: 'null' }] } } },
    rowCount: { type: 'number', required: true },
    elapsedMs: { type: 'number', required: true },
    truncated: { type: 'boolean', required: true },
    truncatedBytes: { type: 'boolean', required: true },
    sampleText: { type: 'string' },
  },
} as const

function renderMarkdownTable(columns: string[], rows: (string | null)[][]): string {
  if (columns.length === 0) return ''
  const header = `| ${columns.join(' | ')} |`
  const divider = `| ${columns.map(() => '---').join(' | ')} |`
  const body = rows.map(r => `| ${r.map(cell => (cell === null ? '*NULL*' : String(cell).replace(/\|/g, '\\|').replace(/\r?\n/g, ' '))).join(' | ')} |`).join('\n')
  return `${header}\n${divider}\n${body}`
}

export async function apply(ctx: Context, config: Config): Promise<void> {
  if (!Number.isInteger(config.maxRows) || !Number.isInteger(config.queryTimeoutMs)) throw new Error('maxRows 和 queryTimeoutMs 必须为整数')
  if (!Number.isInteger(config.maxOutputBytes) || config.maxOutputBytes < 1024) throw new Error('maxOutputBytes 必须为不小于 1024 的整数')
  const schemaRows = schemaRowLimit(config.maxRows)
  const lifetime = new AbortController()
  ctx.effect(() => () => lifetime.abort(), 'dsh-db: cancel active queries')
  const store = await openConnections(connectionFile(config.connectionsFile), config.connections)
  lifetime.signal.throwIfAborted()
  const prompts = await openPromptSettings(promptFile(config.promptFile), {
    glossary: config.promptGlossary,
    rules: config.promptRules,
  })
  lifetime.signal.throwIfAborted()
  ctx.effect(() => () => prompts.settled(), 'dsh-db: finish pending prompt saves')
  ctx.effect(() => () => store.settled(), 'dsh-db: finish pending saves')
  ctx.effect(() => ctx.webServer.register(dbRoute({
    getAuth: () => ctx.get('userAuth') as DatabaseAuthorization | undefined,
    get connections() { return store.connections },
    queryTimeoutMs: config.queryTimeoutMs, maxRows: config.maxRows, allowWrite: config.allowWrite,
    allowDangerousWrite: config.allowDangerousWrite, maxOutputBytes: config.maxOutputBytes,
    signal: lifetime.signal, change: store.change,
    prompt: prompts,
  })), 'dsh-db: routes')

  /**
   * 会话内已知字段：describe 一次就记下来，SQL 报错时直接回给模型。
   * 键为 `${connectionId}:${schema}.${table}`。
   */
  const knownColumns = new Map<string, string[]>()
  const cacheColumns = (connectionId: string, rows: (string | null)[][], columns: string[]) => {
    const schemaIdx = columns.indexOf('table_schema')
    const nameIdx = columns.indexOf('table_name')
    const colIdx = columns.indexOf('column_name')
    if (nameIdx < 0 || colIdx < 0) return
    for (const row of rows) {
      const schema = schemaIdx >= 0 ? String(row[schemaIdx] ?? 'public') : 'public'
      const name = String(row[nameIdx] ?? '')
      const column = row[colIdx]
      if (!name || column === null) continue
      const key = `${connectionId}:${schema}.${name}`
      const list = knownColumns.get(key) ?? []
      if (!list.includes(String(column))) list.push(String(column))
      knownColumns.set(key, list)
    }
  }

  /** 多表结构按表分组渲染，避免一张 7 列的宽表。 */
  const renderStructureGroups = (columns: string[], rows: (string | null)[][]): string => {
    const skip = new Set(['table_schema', 'table_name'])
    const rest = columns.map((name, index) => ({ name, index })).filter(item => !skip.has(item.name))
    const order: string[] = []
    const groups = new Map<string, (string | null)[][]>()
    const nameIdx = columns.indexOf('table_name')
    const schemaIdx = columns.indexOf('table_schema')
    for (const row of rows) {
      const schema = schemaIdx >= 0 ? String(row[schemaIdx] ?? 'public') : 'public'
      const key = `${schema}.${String(row[nameIdx] ?? '')}`
      const bucket = groups.get(key)
      if (bucket === undefined) {
        groups.set(key, [row])
        order.push(key)
      } else {
        bucket.push(row)
      }
    }
    return order.map(key => {
      const body = (groups.get(key) ?? []).map(row => rest.map(item => row[item.index] ?? null))
      return `#### \`${key}\`\n\n${renderMarkdownTable(rest.map(item => item.name), body)}`
    }).join('\n\n')
  }

  ctx.systemPrompt.section({
    name: 'dsh-db:connections',
    order: 115,
    text: () => {
        const active = store.connections.filter(c => c.enabled !== false)
        if (active.length === 0) return ''
        const lines = ['### 可用数据库连接 (dsh-db)']
        for (const c of active) {
          const target = `${c.host ?? 'localhost'}:${c.port ?? 5432}/${c.database ?? '?'}`
          const tableScope = (c.tables && c.tables.length > 0)
            ? `已授权表/视图范围: ${c.tables.join(', ')}`
            : '允许访问所有未受限的表与视图'
          lines.push(`- 连接 ID: \`${c.id}\` (${target}) -> ${tableScope}`)
        }
        lines.push('【重要·问数与统计工作流规范】用户的统计分析、查数、问数、报表生成、指标计算及图表可视化需求，均直接对应数据库中的实体数据。必须直接使用数据库工具链（`db_schema` -> `db_query` -> `db_chart`）完成闭环，绝对禁止去调用知识库工具（如 `knowledge_*`）或者在非结构化文档中查找数据，不要把时间浪费在非结构化文档搜索上！')
        lines.push('使用指引：涉及业务数据查询时，先使用 `db_schema` 获取列字段与样例数据（自动附带前 3 行真实数据，可直接了解枚举与数据格式，切勿重复用 SQL 试探枚举），再使用 `db_query` 执行只读 SQL（SELECT/WITH/EXPLAIN 等）。严格遵守白名单限制。')
        lines.push('查询路径（尽量少往返）：① 先调 `db_schema`（不传 table）拿全量清单 —— 视图注释已说明业务含义，据此选中目标视图；② 用 `tables: ["a","b"]` 一次查看 1–2 张目标视图的字段，不要按名字逐个 describe；③ 直接写最终 SQL 取数，必要时再 `db_chart`。同一口径不要反复试探：视图之间字段命名不统一（如 `profession_*` 用 `deductionscore`，`hzpj_*` 用 `allscore/score/bz/abz`，`zsk_*` 全带下划线后缀），看注释与样例数据比猜列名快。SQL 别名不要用 `rows`、`order`、`desc` 等保留字。')
        lines.push('需要调用数据库里的函数 / 存储过程时：先调 `db_schema` 并传 `kind: "function"`，按返回的参数与返回类型写 SQL；普通函数可以写在 SELECT 里，存储过程需要 CALL，只有 allowWrite 与 allowDangerousWrite 同时开启时才可执行。函数目录是只读的，不受表白名单限制，但执行权限仍由数据库账号决定。')
        lines.push('回答「我能查什么数据」这类元问题时：只调一次 `db_schema`（不传 table），依据清单里的表注释、列数、注释覆盖率与行数估算作答，**不要**为了摸底去跑 count(*) / distinct / 抽样之类的画像 SQL —— 那些查询对回答没有额外价值，只会拖慢响应。')
        lines.push('业务视图命名常识：以 `self_` 开头的视图代表自评环节数据，以 `profession_` 开头的视图代表专业评价环节数据，以 `hzpj_` 开头的视图代表汇总评价环节数据，以 `fbhj_` 开头的视图代表发布环节数据。当用户查询各专业评价扣分时，应优先查看 `profession_` 系列视图。')
        lines.push('【重要·不要暴露库表结构】表名、视图名、函数名、存储过程名、字段名和 SQL 只用于你自己写查询，**绝对不能出现在给用户的回答正文里**（包括「数据来源：xxx 表」这类说明，以及正文里的 SQL 代码块）。向用户说明数据来源与口径时用业务语言，例如「专业评价扣分数据」「专业评价明细数据」，字段说「评价部门」「扣分分值」「单位名称」，而不是 `evaluationdepartment`、`deductionscore`、`orgname`。只有当用户明确要求查看 SQL、表结构、字段清单或函数签名时才输出这些名称。')
        lines.push('图表可视化指引：当用户要求查看数据图表、画图、柱状图/折线图/面积图/饼图时，**只**调用 `db_chart` 工具。可以传 `title` + 完整的 ECharts `option`，也可以传 `connectionId` + `sql` + `chartType` 由插件查询并组装。图表由界面统一渲染，**你的回复正文里不要出现 ```echarts 代码块或 ECharts 配置 JSON** —— 正文只写文字结论与表格。')
        lines.push(...promptLines(prompts.settings))
        return lines.join('\n')
      },
    })

  const find = (id: string) => {
    const conn = store.connections.find(c => c.id === id)
    if (!conn) throw new DbError(`连接不存在: ${id}`, 'DB_NOT_FOUND')
    return conn
  }
  const rethrowDbToolError = (error: unknown): never => {
    if (error instanceof DbError || error instanceof ToolArgsError) throw error
    if (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')) throw error
    const cause = error instanceof Error ? error : undefined
    const message = error instanceof Error ? error.message : String(error)
    if (message === '查询超时') throw new DbError(message, 'DB_TIMEOUT', { cause })
    throw new DbError(message, 'DB_QUERY_FAILED', { cause })
  }
  ctx.tools.register(defineTool({
    name: 'db_connections',
    description: 'List PostgreSQL connections without opening them. Supply testId to test exactly one connection. Credentials are never returned.',
    parameters: { testId: { type: 'string', description: 'Connection ID to test.' } },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: {
        connections: { type: 'array', required: true, items: { type: 'object', additionalProperties: false, properties: {
          id: { type: 'string', required: true }, target: { type: 'string', required: true }, status: { type: 'string', required: true },
          enabled: { type: 'boolean', required: true },
          tables: { type: 'string', required: true }, elapsedMs: { type: 'number' },
        } } },
      } },
      render: (_args, value) => {
        const val = value as { connections?: Array<{ id: string; target: string; status: string; enabled: boolean; tables: string; elapsedMs?: number }> }
        if (!val?.connections) return [{ type: 'text', text: JSON.stringify(value) }]
        const columns = ['连接 ID', '目标数据库', '状态', '可用性', '允许的表/视图', '测试耗时']
        const rows = val.connections.map(c => [
          c.id,
          c.target,
          c.status === 'ok' ? '连通' : (c.status === 'disabled' ? '已禁用' : '未测试'),
          c.enabled ? '启用' : '禁用',
          c.tables,
          c.elapsedMs !== undefined ? `${c.elapsedMs}ms` : '-',
        ])
        return [{ type: 'text', text: `### 数据库连接列表\n\n${renderMarkdownTable(columns, rows)}` }]
      },
    },
    async execute(args, exec) {
      const signal = AbortSignal.any([exec.signal, lifetime.signal]); signal.throwIfAborted()
      try {
        const tested = args.testId === undefined ? undefined : await testConnection(find(args.testId), config.queryTimeoutMs, signal)
        return { connections: store.connections.map(c => ({ id: c.id, target: `${c.host ?? 'localhost'}:${c.port ?? 5432}/${c.database ?? '?'}`,
          status: c.enabled === false ? 'disabled' : (c.id === args.testId ? 'ok' : 'not_tested'),
          enabled: c.enabled !== false,
          tables: c.tables?.join(', ') || 'ALL',
          ...(c.id === args.testId && tested ? { elapsedMs: tested.elapsedMs } : {}),
        })) }
      } catch (error) {
        throw rethrowDbToolError(error)
      }
    },
  }))
  ctx.tools.register(defineTool({
    name: 'db_schema',
    description: 'List accessible PostgreSQL tables across schemas, describe columns of one or more tables (schema.table; default public), or list callable functions/procedures with `kind: "function"`. Start with no table/tables to see the table catalog: table names plus their comments tell you which view holds the data, so you rarely need to describe more than the chosen one or two. Pass `tables` to describe several at once instead of calling repeatedly. With `kind: "function"`, returns function/procedure signatures, return types, languages and comments; optional `schema` and `search` narrow the list. The table allowlist applies to table queries; the function catalog is read-only and is not restricted by it, while executing a function still depends on database privileges. Plain functions can be called inside SELECT; procedures need CALL and therefore allowWrite plus allowDangerousWrite. These names are for your own SQL only — never repeat table, function or column names in the user-facing answer.',
    parameters: {
      connectionId: { type: 'string', required: true },
      table: { type: 'string', description: 'Single table to describe.' },
      tables: { type: 'array', items: { type: 'string' }, description: 'Describe several tables in one call.' },
      sampleRows: { type: 'number', description: 'Rows of sample data to append when describing a single table (default 3, 0 disables).' },
      kind: { type: 'string', enum: ['table', 'function'], description: 'List tables (default) or callable functions/procedures.' },
      schema: { type: 'string', description: 'With kind="function", list only this schema.' },
      search: { type: 'string', description: 'With kind="function", case-insensitive substring filter on qualified name or comment.' },
    },
    output: {
      schema: resultSchema,
      render: (args, value) => {
        const val = value as { columns?: string[]; rows?: (string | null)[][]; rowCount?: number; elapsedMs?: number; sampleText?: string; truncated?: boolean }
        if (!val?.columns || !val?.rows) return [{ type: 'text', text: JSON.stringify(value) }]
        const meta = `\n\n*共 ${val.rowCount ?? val.rows.length} 项 · 耗时 ${val.elapsedMs ?? 0}ms*`
        const sample = val.sampleText ?? ''

        // 函数目录：pg_proc 的签名清单
        if (val.columns.includes('function_name')) {
          const truncated = val.truncated ? '\n\n*函数目录超过行数上限已截断；用 `schema` 或 `search` 缩小范围。*' : ''
          if (val.rows.length === 0) return [{ type: 'text', text: `### 函数与存储过程清单\n\n没有匹配的函数或存储过程。${meta}${truncated}` }]
          return [{
            type: 'text',
            text: `### 函数与存储过程清单（${val.rows.length} 项）\n\n${renderMarkdownTable(val.columns, val.rows)}${meta}${truncated}`,
          }]
        }

        // 多表：按表分组，避免一张 7 列的宽表
        if (val.columns.includes('table_name')) {
          const nameIdx = val.columns.indexOf('table_name')
          const count = new Set(val.rows.map(row => String(row[nameIdx] ?? ''))).size
          return [{
            type: 'text',
            text: `### 表结构（${count} 张）\n\n${renderStructureGroups(val.columns, val.rows)}${meta}`,
          }]
        }

        const tableName = typeof args === 'object' && args !== null && 'table' in args ? String((args as any).table) : ''
        const title = tableName ? `### 表结构: \`${tableName}\`\n\n` : `### 数据库表与视图清单\n\n`
        const table = renderMarkdownTable(val.columns, val.rows)
        return [{ type: 'text', text: `${title}${table}${meta}${sample}` }]
      },
    },
    async execute(args, exec) {
      const signal = AbortSignal.any([exec.signal, lifetime.signal]); signal.throwIfAborted()
      try {
      const conn = find(args.connectionId)
      if (conn.enabled === false) throw new DbError(`数据库连接已禁用: ${conn.id}`, 'DB_UNAVAILABLE')

      // 函数目录是只读元数据，不参与表白名单校验。
      if (args.kind === 'function') {
        return listFunctions(conn, config.queryTimeoutMs, signal, schemaRows, config.maxOutputBytes, {
          schema: typeof args.schema === 'string' ? args.schema : undefined,
          search: typeof args.search === 'string' ? args.search : undefined,
        })
      }

      // `tables` 支持一次看多张，省掉逐个 describe 的往返
      const requested = Array.isArray(args.tables) && args.tables.length > 0
        ? args.tables.map(String)
        : (args.table === undefined ? [] : [String(args.table)])

      if (requested.length === 0) return listTables(conn, config.queryTimeoutMs, conn.tables, signal, schemaRows, config.maxOutputBytes)
      for (const table of requested) assertTableAllowed(table, conn.tables)

      if (requested.length === 1) {
        const [table] = requested as [string]
        const desc = await describeTable(conn, table, config.queryTimeoutMs, signal, schemaRows, config.maxOutputBytes)
        cacheColumns(conn.id, desc.rows, desc.columns)
        const wantSample = typeof args.sampleRows === 'number' ? Math.max(0, Math.min(10, args.sampleRows)) : 3
        let sampleText = ''
        if (wantSample > 0) {
          try {
            const sample = await queryConnection(
              conn,
              `SELECT * FROM ${quoteTable(table)} LIMIT ${wantSample}`,
              Math.min(config.queryTimeoutMs, 5000),
              wantSample,
              false,
              signal,
              false,
              config.maxOutputBytes,
            )
            if (sample.rows.length > 0) {
              sampleText = `\n\n### 样例数据（前 ${sample.rows.length} 行）\n\n${renderMarkdownTable(sample.columns, sample.rows)}`
            }
          } catch {
            // 样例只是参考，取不到就跳过
          }
        }
        return {
          ...desc,
          output: sampleText ? `${desc.output}${sampleText}` : desc.output,
          sampleText,
        }
      }

      const multi = await describeTables(conn, requested, config.queryTimeoutMs, signal, schemaRows, config.maxOutputBytes)
      cacheColumns(conn.id, multi.rows, multi.columns)
      return { ...multi, output: renderStructureGroups(multi.columns, multi.rows), sampleText: '' }
      } catch (error) {
        throw rethrowDbToolError(error)
      }
    },
  }))
  ctx.tools.register(defineTool({
    name: 'db_query',
    description: `Execute one PostgreSQL statement. ${
      config.allowWrite
        ? config.allowDangerousWrite
          ? 'Write mode is enabled (including DDL/utility statements).'
          : 'Write mode is enabled for INSERT / UPDATE / DELETE / MERGE only; DDL, COPY, DO, CALL, GRANT, REVOKE, TRUNCATE and SET ROLE stay blocked.'
        : 'Read-only transaction: SELECT / WITH / VALUES / SHOW / EXPLAIN.'
    } Returns columns and string or null cells (numeric precision preserved), elapsedMs, row truncation and byte truncation. A configured allowlist restricts all physical table references. CTEs and subqueries are allowed; TABLE shorthand and table functions remain rejected. CTE bodies are checked against the allowlist. Summarize results in business terms: never mention table names, column names or the SQL text in the user-facing answer unless the user explicitly asks for them.`,
    parameters: { connectionId: { type: 'string', required: true }, sql: { type: 'string', required: true } },
    output: {
      schema: resultSchema,
      render: (_args, value) => {
        const val = value as { columns?: string[]; rows?: (string | null)[][]; rowCount?: number; elapsedMs?: number; truncated?: boolean; truncatedBytes?: boolean }
        if (!val?.columns || !val?.rows) return [{ type: 'text', text: JSON.stringify(value) }]
        if (val.rows.length === 0) {
          return [{ type: 'text', text: `*查询执行成功，返回 0 行数据 · 耗时 ${val.elapsedMs ?? 0}ms*\n\n0 行通常意味着筛选值与实际数据不匹配（年份 / 季度 / 单位口径）。先用 db_schema 看该视图的样例数据核对取值，再改条件，不要换个写法重复试探。` }]
        }
        const table = renderMarkdownTable(val.columns, val.rows)
        const meta = `\n\n*共 ${val.rowCount ?? val.rows.length} 行 · 耗时 ${val.elapsedMs ?? 0}ms${val.truncated ? ' · 结果已达最大行数限制被截断' : ''}${val.truncatedBytes ? ' · 输出超过字节上限已截断' : ''}*`
        return [{ type: 'text', text: `${table}${meta}` }]
      },
    },
    async execute(args, exec) {
      const signal = AbortSignal.any([exec.signal, lifetime.signal]); signal.throwIfAborted()
      const conn = find(args.connectionId)
      if (conn.enabled === false) throw new DbError(`数据库连接已禁用: ${conn.id}`, 'DB_UNAVAILABLE')
      try {
        return await queryConnection(
          conn,
          args.sql,
          config.queryTimeoutMs,
          config.maxRows,
          config.allowWrite,
          signal,
          config.allowDangerousWrite,
          config.maxOutputBytes,
        )
      } catch (error) {
        // 报错里补上「本会话已知的列」，模型下一轮就能改对，不必再 describe 一次
        const hint = availableColumnsHint(args.sql, key => knownColumns.get(`${conn.id}:${key}`))
        if (hint === '') throw rethrowDbToolError(error)
        const message = error instanceof Error ? error.message : String(error)
        const combined = `${message}${hint}`
        const cause = error instanceof Error ? error : undefined
        if (error instanceof DbError) throw new DbError(combined, error.code, { cause })
        if (message === '查询超时') throw new DbError(combined, 'DB_TIMEOUT', { cause })
        throw new DbError(combined, 'DB_QUERY_FAILED', { cause })
      }
    },
  }))
  ctx.tools.register(defineTool({
    name: 'db_chart',
    description: 'Render an interactive ECharts visualization in the chat. '
      + 'You can either supply a direct ECharts option in `option`, '
      + 'or provide `connectionId` + `sql` (SELECT statement) with `chartType` ("bar"|"line"|"area"|"pie") to query the database and generate the chart automatically. '
      + 'Use this tool WHENEVER the user asks to visualize data, plot scores/trends, or draw a chart.',
    parameters: {
      title: { type: 'string', required: true, description: 'Chart title displayed to the user.' },
      option: { type: 'object', additionalProperties: true, description: 'Complete or partial ECharts option JSON object.' },
      connectionId: { type: 'string', description: 'PostgreSQL connection ID to query data from.' },
      sql: { type: 'string', description: 'SELECT statement to execute against connectionId.' },
      chartType: { type: 'string', enum: ['bar', 'line', 'area', 'pie'], description: 'Chart type if querying via sql (default "bar").' },
      xColumn: { type: 'string', description: 'Column name to use for X-axis / categories.' },
      yColumns: { type: 'array', items: { type: 'string' }, description: 'Column names to use for Y-axis / metrics.' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          title: { type: 'string', required: true },
          chartType: { type: 'string', required: true },
          option: { type: 'object', additionalProperties: true, required: true },
          rowCount: { type: 'number' },
          elapsedMs: { type: 'number' },
        },
      },
      presentationMeta: (_args, value) => {
        const val = value as { title?: string; chartType?: string; option?: Record<string, unknown> }
        return {
          title: val.title ?? '数据图表',
          chartType: val.chartType ?? 'bar',
          option: (val.option as any) ?? {},
        }
      },
      render: (_args, value) => {
        const val = value as { title?: string; chartType?: string; rowCount?: number; elapsedMs?: number }
        const rowInfo = val.rowCount !== undefined ? `，基于 ${val.rowCount} 行数据，耗时 ${val.elapsedMs ?? 0}ms` : ''
        // 只回一句摘要：完整的 option 走 presentationMeta 给界面，不进模型上下文。
        // 否则模型手里握着一份可复制的图表 JSON，很容易在回复里再贴一遍，
        // 同一张图就会渲染两次；顺带每次省下 ~4KB 上下文。
        return [
          {
            type: 'text',
            text: `已生成图表《${val.title ?? '数据图表'}》（${val.chartType ?? 'bar'}${rowInfo}），界面会自动渲染在回答下方。`,
          },
        ]
      },
    },
    async execute(args, exec) {
      const signal = AbortSignal.any([exec.signal, lifetime.signal]); signal.throwIfAborted()
      try {
      const title = String(args.title || '数据图表')
      const connectionId = typeof args.connectionId === 'string' ? args.connectionId : undefined
      const sql = typeof args.sql === 'string' ? args.sql : undefined
      const rawChartType = typeof args.chartType === 'string' ? args.chartType : 'bar'
      let chartType: ChartType = (['bar', 'line', 'area', 'pie'].includes(rawChartType) ? rawChartType : 'bar') as ChartType
      const xColumn = typeof args.xColumn === 'string' ? args.xColumn : undefined
      const yColumns = Array.isArray(args.yColumns) ? args.yColumns.filter((c): c is string => typeof c === 'string') : undefined
      const rawOption = typeof args.option === 'object' && args.option !== null ? (args.option as Record<string, unknown>) : undefined

      if (!rawOption && (!connectionId || !sql)) {
        throw new ToolArgsError(['请至少提供 option 配置对象，或同时提供 connectionId 与 sql 查询'])
      }

      let finalOption: Record<string, unknown> = rawOption ? { ...rawOption } : {}
      let rowCount: number | undefined
      let elapsedMs: number | undefined

      if (connectionId && sql) {
        const conn = find(connectionId)
        if (conn.enabled === false) throw new DbError(`数据库连接已禁用: ${conn.id}`, 'DB_UNAVAILABLE')
        const queryRes = await queryConnection(
          conn,
          sql,
          config.queryTimeoutMs,
          config.maxRows,
          config.allowWrite,
          signal,
          config.allowDangerousWrite,
          config.maxOutputBytes,
        )
        rowCount = queryRes.rowCount
        elapsedMs = queryRes.elapsedMs
        const built = buildChartOptionFromQueryResult(queryRes, {
          title,
          chartType,
          xColumn,
          yColumns,
          customOption: rawOption,
        })
        finalOption = built.option
        chartType = built.chartType
      } else if (finalOption.title === undefined) {
        const colors = getChartColors(true)
        finalOption = {
          title: {
            text: title,
            left: 'center',
            top: 10,
            textStyle: {
              fontFamily: FONT_SANS,
              color: colors.textPrimary,
              fontSize: CHART_TYPE.title.size,
              fontWeight: CHART_TYPE.title.weight,
              lineHeight: CHART_TYPE.title.lineHeight,
            },
          },
          backgroundColor: 'transparent',
          ...finalOption,
        }
      }

      finalOption = sanitizeLosslessJson(finalOption)

      return {
        title,
        chartType,
        option: finalOption as any,
        ...(rowCount !== undefined ? { rowCount } : {}),
        ...(elapsedMs !== undefined ? { elapsedMs } : {}),
      }
      } catch (error) {
        throw rethrowDbToolError(error)
      }
    },
  }))
}
