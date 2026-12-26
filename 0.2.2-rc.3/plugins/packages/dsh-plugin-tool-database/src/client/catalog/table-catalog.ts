/** 表与视图的目录项。 */
export interface TableItem {
  schema: string
  name: string
  fullName: string
  type: 'BASE TABLE' | 'VIEW' | 'MATERIALIZED VIEW'
  comment?: string | null
  /** 列数（来自目录查询，不需要额外 describe）。 */
  columnCount?: number
  /** 有注释的列数；为 0 说明这个视图对模型不可自解释。 */
  commentedColumns?: number
}

/** 字段注释覆盖率，用来提示「这个视图需不需要补 COMMENT」。 */
export function coverageLabel(item: TableItem): string {
  const total = item.columnCount ?? 0
  if (total === 0) return ''
  return `注释 ${item.commentedColumns ?? 0}/${total}`
}

interface TableFilter {
  schema: string
  typeFilter: string
  search: string
}

/** 白名单条目支持 `users` 简写，比较前统一补成 `public.users`。 */
export function qualifyTable(name: string): string {
  return name.includes('.') ? name : `public.${name}`
}

export function tableSchemas(tables: readonly TableItem[]): string[] {
  return [...new Set(tables.map(table => table.schema).filter(Boolean))]
}

export function filterTables(tables: readonly TableItem[], filter: TableFilter): TableItem[] {
  const query = filter.search.trim().toLowerCase()
  return tables.filter(table => {
    if (filter.schema && table.schema !== filter.schema) return false
    if (filter.typeFilter && table.type !== filter.typeFilter) return false
    return !query || table.fullName.toLowerCase().includes(query) || Boolean(table.comment?.toLowerCase().includes(query))
  })
}

export function updateTableSelection(selection: ReadonlySet<string>, names: readonly string[], checked: boolean): Set<string> {
  const next = new Set(selection)
  for (const name of names) {
    if (checked) next.add(name)
    else next.delete(name)
  }
  return next
}
