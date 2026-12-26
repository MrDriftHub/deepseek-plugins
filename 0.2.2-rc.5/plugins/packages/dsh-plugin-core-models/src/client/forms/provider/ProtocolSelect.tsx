import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { IconCheckOutlineRegular, IconChevronDownOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ModelsKey } from '../../i18n/locales.ts'
import { protocolLabel } from './protocol-label.ts'
import form from '../ModelsSection.module.css'
import styles from './ProtocolSelect.module.css'

interface ProtocolSelectProps {
  t: (key: ModelsKey) => string
  protocols: readonly string[]
  value: string
  unsetLabel?: string
  disabled: boolean
  onChange(value: string): void
}

/** Keep the trigger and menu inside the same form and focus scope, including on first setup. */
export function ProtocolSelect({ t, protocols, value, unsetLabel, disabled, onChange }: ProtocolSelectProps) {
  const id = useId()
  const menu = useRef<HTMLDivElement>(null)
  const [cursor, setCursor] = useState(-1)
  const choices = unsetLabel === undefined ? protocols : ['', ...protocols]
  const name = (key: string) => key ? protocolLabel(t, key) : unsetLabel ?? t('customApiUnset')
  const selected = Math.max(0, choices.indexOf(value))
  const open = !disabled && cursor >= 0 && cursor < choices.length

  useLayoutEffect(() => {
    const list = menu.current, anchor = list?.parentElement
    const win = list?.ownerDocument.defaultView
    if (!open || !list || !anchor || !win) return
    // Keep the inline fallback inside its scroll pane on older browsers.
    // On short screens the top layer lets the menu use the full viewport.
    let pane = anchor.parentElement
    while (pane && win.getComputedStyle(pane).overflowY === 'visible') pane = pane.parentElement
    const floating = typeof list.showPopover === 'function'
    if (floating) {
      list.setAttribute('popover', 'manual')
      list.showPopover()
    }
    const place = () => {
      const box = anchor.getBoundingClientRect(), clip = pane?.getBoundingClientRect()
      const top = Math.max(0, clip?.top ?? 0), bottom = Math.min(win.innerHeight, clip?.bottom ?? Infinity)
      if (box.bottom <= top || box.top >= bottom) { setCursor(-1); return }
      if (floating) list.style.width = box.width + 'px'
      const below = (floating ? win.innerHeight : bottom) - box.bottom - 6
      const above = box.top - (floating ? 0 : top) - 6
      const up = below < Math.min(list.scrollHeight + 2, 240) && above > below
      list.dataset.side = up ? 'above' : 'below'
      list.style.maxHeight = Math.max(0, Math.min(240, up ? above : below)) + 'px'
      if (floating) {
        list.style.left = box.left + 'px'
        list.style.top = (up ? box.top - list.offsetHeight - 4 : box.bottom + 4) + 'px'
      }
    }
    const dismiss = (event: PointerEvent) => {
      if (!anchor.contains(event.target as Node)) setCursor(-1)
    }
    place()
    win.addEventListener('resize', place)
    win.addEventListener('scroll', place, true)
    win.addEventListener('pointerdown', dismiss, true)
    return () => {
      win.removeEventListener('resize', place)
      win.removeEventListener('scroll', place, true)
      win.removeEventListener('pointerdown', dismiss, true)
      if (floating && list.matches(':popover-open')) list.hidePopover()
    }
  }, [open, choices.length])

  useLayoutEffect(() => {
    const list = menu.current, row = list?.children[cursor] as HTMLElement | undefined
    if (!list || !row) return
    if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop
    else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight
    }
  }, [cursor, open])

  function choose(next: string) {
    setCursor(-1)
    if (value !== next) onChange(next)
  }
  function navigate(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.nativeEvent.isComposing || event.ctrlKey || event.metaKey) return
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        const step = event.key === 'ArrowDown' ? 1 : -1
        setCursor(open ? (cursor + step + choices.length) % choices.length : selected)
        break
      }
      case 'Home': setCursor(0); break
      case 'End': setCursor(choices.length - 1); break
      case 'Enter':
      case ' ':
        if (open) choose(choices[cursor])
        else setCursor(selected)
        break
      case 'Escape':
        if (!open) return
        setCursor(-1)
        break
      default: return
    }
    event.preventDefault()
    event.stopPropagation()
  }

  return <div className={form['field']}>
    <label htmlFor={id} className={form['fieldLabel']}>{t('customApi')}</label>
    <div className={styles['picker']}>
      <button id={id} type="button" role="combobox" className={`${form['input']} ${styles['trigger']}`}
        aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? id + '-list' : undefined}
        aria-activedescendant={open ? id + '-' + cursor : undefined} disabled={disabled || !choices.length}
        onKeyDown={navigate} onBlur={() => setCursor(-1)}
        onClick={event => {
          event.currentTarget.focus({ preventScroll: true })
          setCursor(open ? -1 : selected)
        }}>
        <span>{name(value)}</span>
        <IconChevronDownOutlineRegular size={16} />
      </button>
      {open && <div className={styles['menu']} ref={menu} id={id + '-list'} role="listbox" tabIndex={-1}
        aria-label={t('customApi')} onMouseDown={event => event.preventDefault()}>
        {choices.map((choice, index) => <div key={choice} id={id + '-' + index} role="option"
          aria-selected={choice === value} data-active={cursor === index || undefined}
          onMouseMove={() => setCursor(index)} onClick={() => choose(choice)}>
          <span>{name(choice)}</span>
          {choice === value && <IconCheckOutlineRegular size={14} />}
        </div>)}
      </div>}
    </div>
  </div>
}
