/**
 * 连接总览页：筛选、卡片网格与加载状态。
 * @module dsh-db/client/ConnectionLanding
 */

import { useState } from 'react'
import { Input } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ConnectionConfig } from '../api.js'
import { ConnectionGrid } from './ConnectionGrid.js'
import { Select } from '../components/Select.js'
import { connectionName } from './connection.js'

export function ConnectionLanding({ canEdit, connections, status, selectedId, busy, onOpen, onTest, onEdit, onDelete }: {
  canEdit: boolean
  connections: ConnectionConfig[]
  status: 'loading' | 'ready' | 'error'
  selectedId: string
  busy: string
  onOpen: (id: string) => void
  onTest: (connection: ConnectionConfig) => void
  onEdit: (connection: ConnectionConfig) => void
  onDelete: (connection: ConnectionConfig) => void
}) {
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<'name' | 'status'>('name')
  const normalized = query.trim().toLowerCase()
  const visibleConnections = connections
    .filter(connection => normalized === ''
      || connectionName(connection).toLowerCase().includes(normalized)
      || (connection.host ?? '').toLowerCase().includes(normalized)
      || connection.id.toLowerCase().includes(normalized))
    .sort((left, right) => {
      if (sort === 'status') {
        const delta = Number(right.enabled !== false) - Number(left.enabled !== false)
        if (delta !== 0) return delta
      }
      return connectionName(left).localeCompare(connectionName(right), 'zh-Hans-CN')
    })

  if (status === 'loading') {
    return <section className="dshDbLanding" aria-label="正在加载连接" aria-busy="true">
      <div className="dshDbConnGrid" aria-hidden="true">
        {[0, 1, 2].map(index => <div key={index} className="dshDbCardSkeleton"><span /><span /><span /></div>)}
      </div>
    </section>
  }

  if (status === 'error') return <p className="dshDbConnEmpty" role="alert">连接加载失败</p>
  if (connections.length === 0) return <p className="dshDbConnEmpty">还没有数据库连接</p>

  return <section className="dshDbLanding" aria-label="数据库连接">
    {connections.length > 4 && <div className="dshDbConnToolbar">
      <Input className="dshDbInput" value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索连接名、主机或数据库" aria-label="搜索连接" />
      <Select
        value={sort}
        ariaLabel="连接排序"
        options={[{ value: 'name', label: '按名称' }, { value: 'status', label: '按状态' }]}
        onChange={setSort}
      />
    </div>}
    {visibleConnections.length === 0 ? <p className="dshDbEmpty dshDbConnNoMatch">没有匹配的连接</p> : <ConnectionGrid
      canEdit={canEdit}
      connections={visibleConnections}
      selectedId={selectedId}
      busy={busy}
      onOpen={onOpen}
      onTest={onTest}
      onEdit={onEdit}
      onDelete={onDelete}
    />}
  </section>
}
