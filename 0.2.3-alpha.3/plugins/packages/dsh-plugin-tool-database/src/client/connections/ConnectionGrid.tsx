import { useEffect, useRef, useState, type RefObject } from 'react'
import { Button, IconDatabaseOutlineRegular, IconEllipsisOutlineRegular, Menu } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ConnectionConfig } from '../api.js'
import { connectionEndpoint, connectionName } from './connection.js'

const menuItems = [
  { id: 'test', label: '测试' },
  { id: 'edit', label: '编辑' },
  { id: 'delete', label: '删除', danger: true },
] as const

export function ConnectionGrid({ canEdit, connections, selectedId, busy, onOpen, onTest, onEdit, onDelete }: {
  connections: ConnectionConfig[]
  selectedId: string
  canEdit: boolean
  busy: string
  onOpen: (id: string) => void
  onTest: (connection: ConnectionConfig) => void
  onEdit: (connection: ConnectionConfig) => void
  onDelete: (connection: ConnectionConfig) => void
}) {
  const returnId = useRef(selectedId)
  const returnButton = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (document.activeElement === document.body) returnButton.current?.focus()
  }, [])

  return <div className="dshDbConnGrid">
    {connections.map(connection => <ConnectionCard
      canEdit={canEdit}
      key={connection.id}
      connection={connection}
      returnButton={connection.id === returnId.current ? returnButton : undefined}
      busy={busy}
      onOpen={onOpen}
      onTest={onTest}
      onEdit={onEdit}
      onDelete={onDelete}
    />)}
  </div>
}

function ConnectionCard({ canEdit, connection, returnButton, busy, onOpen, onTest, onEdit, onDelete }: {
  connection: ConnectionConfig
  returnButton?: RefObject<HTMLButtonElement>
  canEdit: boolean
  busy: string
  onOpen: (id: string) => void
  onTest: (connection: ConnectionConfig) => void
  onEdit: (connection: ConnectionConfig) => void
  onDelete: (connection: ConnectionConfig) => void
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const menuButton = useRef<HTMLButtonElement>(null)
  const enabled = connection.enabled !== false
  const count = connection.tables?.length ?? 0
  const scope = count ? `${count} 项` : '全部表与视图'
  const name = connectionName(connection)
  const endpoint = connectionEndpoint(connection)

  function selectAction(action: string) {
    setMenuOpen(false)
    if (busy) return
    menuButton.current?.focus({ preventScroll: true })
    switch (action) {
      case 'test': onTest(connection); break
      case 'edit': onEdit(connection); break
      case 'delete': onDelete(connection); break
    }
  }

  return <article className="dshDbConnTileWrap">
    <button ref={returnButton} type="button" className="dshDbConnTile" disabled={!!busy}
      onClick={() => onOpen(connection.id)}>
      <span className="dshDbConnTileHead">
        <span className="dshDbConnGlyph" aria-hidden="true"><IconDatabaseOutlineRegular size={16} /></span>
        <span className="dshDbConnTileName" title={name}>{name}</span>
        <span className="dshDbConnState" data-enabled={enabled}>{enabled ? '已启用' : '已禁用'}</span>
      </span>
      <span className="dshDbConnTileMeta" title={endpoint}>{endpoint}</span>
      <span className="dshDbConnTileScope">模型范围 · {scope}</span>
    </button>
    {canEdit && <Menu open={menuOpen} onClose={() => setMenuOpen(false)} items={menuItems} onSelect={selectAction}
      dense autoFocus portal align="end" className="dshDbConnMenuAnchor"
      anchor={<Button ref={menuButton} type="button" size="sm" variant="ghost" className="dshDbConnMenuBtn"
        aria-label={`更多操作，${name}（${endpoint}）`} aria-haspopup="menu" aria-expanded={menuOpen}
        disabled={!!busy} icon={<IconEllipsisOutlineRegular size={14} aria-hidden="true" />}
        onClick={() => setMenuOpen(value => !value)} onKeyDown={event => {
          if (menuOpen || event.key !== 'ArrowDown') return
          event.preventDefault()
          setMenuOpen(true)
        }} />}
    />}
  </article>
}
