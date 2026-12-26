import { useEffect, useState } from 'react'
import type { QueryResult } from '../api.js'
import type { TableItem } from './table-catalog.js'
import { toFunctionItems, type FunctionItem } from './function-catalog.js'

type Catalog<T> = {
  connectionId: string
  items: T[] | null
  status: 'loading' | 'ready' | 'error'
  truncated?: boolean
}

export function useCatalog<T>(
  connectionId: string,
  load: (id: string, signal: AbortSignal) => Promise<QueryResult>,
  parse: (result: QueryResult) => T[],
) {
  const [catalog, setCatalog] = useState<Catalog<T> | null>(null)
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    if (!connectionId) return
    const controller = new AbortController()
    setCatalog(previous => ({
      connectionId,
      items: previous?.connectionId === connectionId ? previous.items : null,
      status: 'loading',
    }))
    void load(connectionId, controller.signal).then(result => {
      if (!controller.signal.aborted) {
        setCatalog({ connectionId, items: parse(result), status: 'ready', truncated: result.truncated })
      }
    }).catch(() => {
      if (!controller.signal.aborted) {
        setCatalog(previous => previous?.connectionId === connectionId ? { ...previous, status: 'error' } : previous)
      }
    })
    return () => controller.abort()
  }, [connectionId, load, parse, revision])

  return {
    state: catalog?.connectionId === connectionId ? catalog : null,
    refresh: () => setRevision(value => value + 1),
  }
}

export function tableItems({ rows }: QueryResult): TableItem[] {
  return rows.filter(row => row[0] && row[1]).map(row => ({
    schema: row[0] ?? '',
    name: row[1] ?? '',
    fullName: `${row[0]}.${row[1]}`,
    type: row[2] === 'VIEW' || row[2] === 'MATERIALIZED VIEW' ? row[2] : 'BASE TABLE',
    comment: row[3] || null,
    columnCount: Number(row[4] ?? 0),
    commentedColumns: Number(row[5] ?? 0),
  }))
}

export function functionItems({ columns, rows }: QueryResult): FunctionItem[] {
  return toFunctionItems(columns, rows)
}

