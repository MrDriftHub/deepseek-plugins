import { useState, type ReactNode } from 'react'
import { IconEllipsisOutlineRegular, Menu, MenuItemButton, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import { useWords } from '../locales/messages'

export type Choice = { id: string; title: string; tip?: string; danger?: boolean }
export function Options({ label, items, onSelect, button, selected, align = 'end' }: {
  label: string; items: Choice[]; onSelect(key: string): void; button?: ReactNode; selected?: string
  align?: 'start' | 'end'
}) {
  const [open, setOpen] = useState(false)
  const l = useWords()
  if (!items.length) return null
  const trigger = <button type="button" className={button ? 'cu-plain' : 'cu-dots'} aria-label={label}
    aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
    {button ?? <IconEllipsisOutlineRegular size={16}/>}
  </button>
  const choose = (id: string) => { setOpen(false); onSelect(id) }
  return <Menu open={open} side="bottom" align={align} portal compact autoFocus selectedId={selected} listClassName="cu-popup cu-options"
    anchor={button ? trigger : <Tooltip label={l.more} side="bottom" delayMs={500} disabled={open} portal>
      {trigger}
    </Tooltip>}
    items={button ? items.map(({id,title}) => ({id,label:title})) : []}
    onClose={() => setOpen(false)} onSelect={choose}>
    {!button && items.map(({id,title,tip,danger}) => {
      const action = <MenuItemButton key={id} danger={danger} onSelect={() => choose(id)}>
        {tip ? <><span aria-hidden="true">{title}</span><span className="cu-sr">{tip}</span></> : title}
      </MenuItemButton>
      return tip ? <Tooltip key={id} label={tip} side="bottom" delayMs={500} portal>
        <div>{action}</div>
      </Tooltip> : action
    })}
  </Menu>
}
