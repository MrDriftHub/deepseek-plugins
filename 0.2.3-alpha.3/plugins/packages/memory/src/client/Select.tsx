import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'

export interface Option { id: string; text: string }
interface Props {
  label: string
  options: Option[]
  value: string
  change(id: string): void
  invalid?: boolean
}

// Keep the list inside our settings section, outside its scrolling field area.
export function Select({ label, value, options, change, invalid }: Props) {
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const id = useId()
  const selected = Math.max(0, options.findIndex(option => option.id === value))
  const [active, highlight] = useState(-1)
  const open = active >= 0
  const panel = trigger.current?.closest<HTMLElement>('.mem-settings,.ymc-root,.ymc-dialog')
  function pick(index: number) {
    highlight(-1)
    if (options[index]) change(options[index].id)
  }
  function keys(e: KeyboardEvent) {
    if (e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      highlight(open ? (active + (e.key === 'ArrowUp' ? -1 : 1) + options.length) % options.length : selected)
    } else if (e.key === 'Enter' || e.key === ' ') open ? pick(active) : highlight(selected)
    else if (e.key === 'Home' || e.key === 'End') highlight(e.key === 'Home' ? 0 : options.length - 1)
    else if (e.key === 'Escape' && open) highlight(-1)
    else return
    e.stopPropagation()
    e.preventDefault()
  }
  useLayoutEffect(() => {
    const anchor = trigger.current, list = menu.current
    if (!open || !panel || !anchor || !list) return
    function place() {
      if (!anchor || !list || !panel) return
      const bounds = panel.getBoundingClientRect(), rect = anchor.getBoundingClientRect()
      const viewport = (anchor.closest('.mem-fields,.ymc-scroll,.dialog-body')??panel).getBoundingClientRect()
      if (rect.bottom <= viewport.top || rect.top >= viewport.bottom) return highlight(-1)
      const below = Math.min(innerHeight, bounds.bottom) - rect.bottom - 5
      const above = rect.top - Math.max(0, bounds.top) - 5
      list.style.width = Math.min(Math.max(rect.width, 112), bounds.width) + 'px'
      const flip = below < Math.min(260, list.scrollHeight + 2) && above > below
      list.style.maxHeight = Math.max(0, Math.min(260, flip ? above : below)) + 'px'
      list.style.left = Math.max(0, Math.min(rect.left - bounds.left, bounds.width - list.offsetWidth)) + 'px'
      list.style.top = ((flip ? rect.top - list.offsetHeight - 4 : rect.bottom + 4) - bounds.top) + 'px'
    }
    place()
    const scroll = (e: Event) => { if (e.target !== list) place() }
    const outside = (e: PointerEvent) => {
      if (e.target instanceof Node && !anchor.contains(e.target) && !list.contains(e.target)) highlight(-1)
    }
    const observer = new ResizeObserver(place)
    observer.observe(panel)
    observer.observe(anchor)
    document.addEventListener('scroll', scroll, true)
    document.addEventListener('pointerdown', outside, true)
    window.addEventListener('resize', place)
    return () => {
      observer.disconnect()
      document.removeEventListener('scroll', scroll, true)
      document.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('resize', place)
    }
  }, [open, panel, options.length])
  useLayoutEffect(() => {
    const list = menu.current
    const item = list?.children[active] as HTMLElement | undefined
    if (!list || !item) return
    if (item.offsetTop < list.scrollTop) list.scrollTop = item.offsetTop
    if (item.offsetTop + item.offsetHeight > list.clientHeight + list.scrollTop)
      list.scrollTop = item.offsetTop + item.offsetHeight - list.clientHeight
  }, [active])
  return <>
    <button type="button" className="mem-select" role="combobox" ref={trigger} aria-label={label}
      aria-expanded={open} aria-controls={open ? id : undefined} aria-invalid={invalid}
      aria-activedescendant={open ? id + '-' + active : undefined} onKeyDown={keys}
      title={options[selected]?.text} onBlur={() => highlight(-1)}
      onClick={e => { e.currentTarget.focus({preventScroll: true}); highlight(open ? -1 : selected) }}>
      <span>{options[selected]?.text}</span>
      <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m3 6 5 5 5-5"/></svg>
    </button>
    {open && panel && createPortal(<div className="mem-options" ref={menu} id={id} role="listbox" aria-label={label}
      onMouseDown={e => e.preventDefault()}>
      {options.map((opt, i) => <div id={id+'-'+i} role="option" key={opt.id} aria-selected={opt.id === value}
        data-active={i === active || undefined} onMouseMove={() => highlight(i)} onClick={() => pick(i)}>
        <span>{opt.text}</span>{opt.id === value && <span aria-hidden="true">✓</span>}
      </div>)}
    </div>, panel)}
  </>
}
