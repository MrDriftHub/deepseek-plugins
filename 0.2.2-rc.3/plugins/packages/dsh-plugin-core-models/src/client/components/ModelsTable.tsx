import { useState } from 'react'
import { IconEllipsisOutlineRegular, Menu, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { CatalogGroup, CatalogModel } from '../../contracts/catalog.js'
import styles from '../pages/ModelsPage.module.css'

export interface ModelRow extends CatalogModel {
  provider: string
  supplier: string
}

function tokens(count: number | undefined) {
  return count && count > 0 ? count.toLocaleString('en-US') : '—'
}

interface Actions {
  edit(row: ModelRow): void
  remove(row: ModelRow): void
}

function RowActions({ row, edit, remove }: Actions & { row: ModelRow }) {
  const [open, setOpen] = useState(false)
  return <Menu open={open} align="end" portal compact autoFocus listClassName={styles.menu}
    onClose={() => setOpen(false)}
    items={[{ id: 'edit', label: '编辑' }, { id: 'delete', label: '删除', danger: true }]}
    onSelect={id => {
      setOpen(false)
      if (id === 'edit') edit(row)
      if (id === 'delete') remove(row)
    }}
    anchor={<Tooltip label="操作" disabled={open} side="bottom">
      <button type="button" className={styles.more} aria-haspopup="menu" aria-expanded={open}
        aria-label={row.name + ' 操作'} onClick={() => setOpen(current => !current)}>
        <IconEllipsisOutlineRegular size={18} />
      </button>
    </Tooltip>} />
}

export function ModelsTable({ groups, search, edit, remove }: Actions & { groups: CatalogGroup[]; search: string }) {
  const query = search.trim().toLowerCase()
  const rows = groups.flatMap(group => group.models.map(model => ({
    ...model, provider: group.provider, supplier: group.name || group.provider,
  }))).filter(row => [row.id, row.name, row.provider, row.supplier, row.baseURL ?? ''].some(value => value.toLowerCase().includes(query)))
  return <div className={styles.scroll}>
    <table className={styles.table} aria-label="模型列表">
      <thead><tr><th>模型名称</th><th>供应商</th><th>地址</th><th>上下文窗口</th><th>最大输出</th><th>操作</th></tr></thead>
      <tbody>{rows.map(row => <tr key={JSON.stringify([row.provider, row.id])}>
        <td><span>{row.name}</span></td>
        <td><span>{row.supplier}</span></td>
        <td><span>{row.baseURL || '—'}</span></td>
        <td><span>{tokens(row.contextWindow)}</span></td>
        <td><span>{tokens(row.maxTokens)}</span></td>
        <td><RowActions row={row} edit={edit} remove={remove} /></td>
      </tr>)}</tbody>
    </table>
    {!rows.length && <p role="status" className={styles.empty}>{query ? '没有匹配的模型' : '暂无模型'}</p>}
  </div>
}
