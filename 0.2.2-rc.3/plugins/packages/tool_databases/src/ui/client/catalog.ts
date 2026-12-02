/** 表与视图目录的筛选和草稿选择。 */
import type { TableItem } from './DbPanelParts.js'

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
