import { useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent, ReactElement } from 'react'
import type { ConfigurationFormSupplier } from '../../contracts/configuration.js'
import styles from '../forms/ModelsSection.module.css'

export function SupplierChoice({ supplier, disabled }: { supplier: ConfigurationFormSupplier; disabled: boolean }): ReactElement | null {
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null)
  const menuId = useId()
  const visible = open && !disabled
  const selected = supplier.options.find(option => option.id === supplier.selected)
  useEffect(() => {
    if (!visible) return
    menu.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus()
    const document = anchor.current?.ownerDocument
    const dismiss = (event: PointerEvent) => {
      if (!anchor.current?.contains(event.target as Node)) setOpen(false)
    }
    document?.addEventListener('pointerdown', dismiss)
    return () => document?.removeEventListener('pointerdown', dismiss)
  }, [visible])
  useEffect(() => { if (disabled) setOpen(false) }, [disabled])
  function close() { setOpen(false); trigger.current?.focus() }
  function keyboard(event: KeyboardEvent<HTMLDivElement>) {
    if (disabled) return
    if (event.key === 'Escape' && visible) {
      event.preventDefault()
      event.stopPropagation()
      close()
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    if (!visible) { setOpen(true); return }
    const options = Array.from(menu.current?.querySelectorAll('button') ?? [])
    const index = options.indexOf(event.target as HTMLButtonElement)
    options[(index + (event.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length]?.focus()
  }
  if (!selected) return null
  const label = supplier.label ?? '供应商'
  return <div ref={anchor} className={styles['settingsChoice']} onKeyDown={keyboard}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}>
    <button ref={trigger} className={styles['secondaryButton']} type="button" aria-label={label + '：' + selected.title}
      aria-haspopup="listbox" aria-controls={visible ? menuId : undefined} aria-expanded={visible} disabled={disabled}
      onClick={() => setOpen(value => !value)}>
      <span>{selected.title}</span><span className={styles['settingsChoiceChevron']} aria-hidden="true" />
    </button>
    {visible && <div ref={menu} id={menuId} className={styles['settingsChoiceOptions']} role="listbox" aria-label={label}>
      {supplier.options.map(option => <button key={option.id} type="button" role="option" aria-selected={option.id === supplier.selected} tabIndex={-1}
        onClick={() => { close(); supplier.select(option.id) }}>{option.title}</button>)}
    </div>}
  </div>
}
