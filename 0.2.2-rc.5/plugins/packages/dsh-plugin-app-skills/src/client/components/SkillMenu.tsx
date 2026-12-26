import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { MarketTranslate } from '../i18n/messages.ts'

/** Keyboard-accessible actions on a skill card footer. */
export function SkillMenu({ name, busy, t, onPreview, remove }: {
  name: string; busy: boolean; t: MarketTranslate
  onPreview(trigger: HTMLButtonElement): void
  remove?: { label: string; run(trigger: HTMLButtonElement): void }
}) {
  const [open, setOpen] = useState(false)
  const seat = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const menuId = useId()
  const dismiss = () => { setOpen(false); trigger.current?.focus() }
  useLayoutEffect(() => {
    if (open) menu.current?.querySelector('button')?.focus()
  }, [open])
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !seat.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  }, [open])

  function navigate(event: KeyboardEvent<HTMLDivElement>): void {
    if (!open) return
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); dismiss(); return }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    const items = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])
    if (!items.length) return
    const active = items.findIndex(item => item === document.activeElement)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : event.key === 'ArrowDown' ? (active + 1) % items.length : (active + items.length - 1) % items.length
    event.preventDefault()
    items[next]?.focus()
  }

  return <div ref={seat} className="dsh-market-card-menu-seat" onKeyDown={navigate}
    onBlur={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}>
    <button ref={trigger} className="dsh-market-card-more" type="button" aria-label={t('skillActions', { name })}
      aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} disabled={busy}
      onClick={() => setOpen(current => !current)} onKeyDown={event => {
        if (!open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) { event.preventDefault(); setOpen(true) }
      }}>
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
        <circle cx="3" cy="8" r="1.05" /><circle cx="8" cy="8" r="1.05" /><circle cx="13" cy="8" r="1.05" />
      </svg>
    </button>
    {open && <div ref={menu} id={menuId} className="dsh-market-card-menu" role="menu" aria-label={t('skillActions', { name })}>
      <button type="button" role="menuitem" tabIndex={-1} onClick={() => {
        dismiss(); if (trigger.current) onPreview(trigger.current)
      }}>{t('viewSkill')}</button>
      {remove && <button type="button" role="menuitem" tabIndex={-1} data-danger onClick={() => {
        dismiss(); if (trigger.current) remove.run(trigger.current)
      }}>{remove.label}</button>}
    </div>}
  </div>
}
