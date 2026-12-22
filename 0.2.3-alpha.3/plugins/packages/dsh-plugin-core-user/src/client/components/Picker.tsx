import { useState } from 'react'
import { IconChevronDownOutlineRegular, Menu } from '@deepseek-ai/dsh-client-ui-primitives'

export function Picker({ label, items, value, onChange, disabled, pager = false }: {
  label: string; items: {id:string; label:string}[]; value:string; onChange(id:string):void
  disabled?: boolean; pager?: boolean
}) {
  const [open,setOpen] = useState(false)
  const selected = items.find(item => item.id === value)?.label ?? '—'
  return <Menu open={open} side={pager ? 'top' : 'bottom'} align="start" portal compact autoFocus
    className="cu-picker" listClassName="cu-popup" maxVisibleRows={6} minWidthFromAnchor
    selectedId={value} items={items} onClose={() => setOpen(false)}
    onSelect={id => { setOpen(false); if (id !== value) onChange(id) }}
    anchor={<button type="button" className="cu-picker-button" disabled={disabled || !items.length}
      aria-haspopup="menu" aria-expanded={open} aria-label={pager ? selected : label + ' ' + selected} onClick={() => setOpen(!open)}>
      <span>{selected}</span><IconChevronDownOutlineRegular size={14}/>
    </button>}/>
}
