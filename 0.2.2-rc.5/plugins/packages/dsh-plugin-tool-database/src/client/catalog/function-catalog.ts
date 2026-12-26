/**
 * 函数 / 存储过程目录的映射与筛选（纯函数）。
 *
 * 后端 `pg_proc` 查询返回原始行，这里负责转成 UI 模型、生成中文类型名与
 * 按 Schema / 类型 / 搜索词筛选。不依赖 React，便于单元测试。
 * @module dsh-db/client/function-catalog
 */

export interface FunctionItem {
  schema: string
  name: string
  fullName: string
  /** FUNCTION / PROCEDURE / AGGREGATE / WINDOW */
  kind: string
  /** 参数列表，已由 pg_get_function_arguments 格式化。 */
  arguments: string
  /** 返回类型；存储过程没有返回类型时为 null。 */
  returns: string | null
  /** 实现语言，例如 sql、plpgsql、internal。 */
  language: string
  comment: string | null
}

export const FUNCTION_KINDS = ['FUNCTION', 'PROCEDURE', 'AGGREGATE', 'WINDOW'] as const

const KIND_LABELS: Record<string, string> = {
  FUNCTION: '函数',
  PROCEDURE: '存储过程',
  AGGREGATE: '聚合函数',
  WINDOW: '窗口函数',
}

/** 类型徽标文案；未知类型原样显示，避免目录扩展后静默丢信息。 */
export function functionKindLabel(kind: string): string {
  return KIND_LABELS[kind] ?? kind
}

/** 去重后的 Schema 列表，用于筛选下拉。 */
export function functionSchemas(items: readonly FunctionItem[]): string[] {
  return [...new Set(items.map(item => item.schema).filter(Boolean))]
}

function cell(row: readonly (string | null)[], index: number): string | null {
  if (index < 0) return null
  return row[index] ?? null
}

/** 把 `/functions` 查询结果转成 UI 模型；缺列或缺少函数名时跳过。 */
export function toFunctionItems(
  columns: readonly string[],
  rows: readonly (readonly (string | null)[])[],
): FunctionItem[] {
  const schemaIndex = columns.indexOf('function_schema')
  const nameIndex = columns.indexOf('function_name')
  const kindIndex = columns.indexOf('function_kind')
  const languageIndex = columns.indexOf('language')
  const argumentsIndex = columns.indexOf('arguments')
  const returnsIndex = columns.indexOf('returns')
  const commentIndex = columns.indexOf('function_comment')
  return rows
    .map(row => {
      const schema = cell(row, schemaIndex) ?? 'public'
      const name = cell(row, nameIndex)
      if (!name) return null
      const returns = cell(row, returnsIndex)
      return {
        schema,
        name,
        fullName: `${schema}.${name}`,
        kind: cell(row, kindIndex) ?? 'FUNCTION',
        arguments: cell(row, argumentsIndex) ?? '',
        returns: returns === '' ? null : returns,
        language: cell(row, languageIndex) ?? '',
        comment: cell(row, commentIndex),
      }
    })
    .filter((item): item is FunctionItem => item !== null)
}

export interface FunctionFilter {
  schema: string
  kind: string
  search: string
}

/** 按 Schema / 函数类型 / 搜索词筛选；搜索覆盖限定名、参数、返回类型与注释。 */
export function filterFunctions(
  items: readonly FunctionItem[],
  filter: FunctionFilter,
): FunctionItem[] {
  const query = filter.search.trim().toLowerCase()
  return items.filter(item => {
    if (filter.schema && item.schema !== filter.schema) return false
    if (filter.kind && item.kind !== filter.kind) return false
    if (query) {
      const haystack = `${item.fullName} ${item.arguments} ${item.returns ?? ''} ${item.comment ?? ''}`.toLowerCase()
      if (!haystack.includes(query)) return false
    }
    return true
  })
}
