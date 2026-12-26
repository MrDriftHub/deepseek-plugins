import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyEvent, type RefObject } from 'react'
import { monitorTabs, type Tab } from './api'
import type { Key, Translate } from './locales'

const icons = {
  back: 'M20 12H4m7-7-7 7 7 7',
  open: 'M14 4h6v6m0-6L9 15M10 5H4v15h15v-6',
  refresh: 'M20 5v5h-5M20 10a8 8 0 1 0 0 5',
  expand: 'M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5', collapse: 'M4 9h5V4m6 0v5h5M9 20v-5H4m16 0h-5v5',
  calendar: 'M3 5h18v16H3zM7 3v4m10-4v4M3 10h18',
  layers: 'm2 7 10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
  book: 'M2 5q5-2 10 0 5-2 10 0v15q-5-2-10 0-5-2-10 0zM12 5v15',
  layout: 'M3 4h18v16H3zM3 10h18M10 10v10',
  list: 'M3 4h18v16H3zM7 9h.1M7 15h.1M11 9h6m-6 6h6',
  yes: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM8 12l3 3 5-6',
  no: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM9 9l6 6m0-6-6 6',
  medal: 'M19 9A7 7 0 1 1 5 9a7 7 0 0 1 14 0ZM7 14l-2 8 7-4 7 4-2-8',
  watch: 'M21 14a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 5V2M9 2h6m-3 12 4-5',
  logo: 'M8 5H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M9 2h6a1 1 0 0 1 1 1v3H8V3a1 1 0 0 1 1-1ZM8 14l3 3 5-6',
  sparkles: 'M10 3c.9 6.6 2.4 8.1 9 9-6.6.9-8.1 2.4-9 9-.9-6.6-2.4-8.1-9-9 6.6-.9 8.1-2.4 9-9ZM19 2v6m-3-3h6m-2 12v4m-2-2h4',
  file: 'M5 2h9l5 5v15H5zM14 2v6h5M8 12h8M8 16h6',
  search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5',
  close: 'M5 5l14 14M5 19 19 5', add: 'M12 4v16M4 12h16',
  next: 'm9 5 7 7-7 7', previous: 'm15 5-7 7 7 7', down: 'm6 9 6 6 6-6',
  check: 'm4 12 5 5L20 6',
  run: 'M6 4l13 8-13 8z', stop: 'M5 5h14v14H5z',
  history: 'M3 4v6h6M3 10a9 9 0 1 1 2 8M12 7v5l4 2',
  more: 'M3.5 12h.2m8.2 0h.2m8.2 0h.2',
}
export function Icon({ name, size = 16 }: { name: keyof typeof icons; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth={name === 'more' ? 3.2 : 1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={icons[name]} />
  </svg>
}

const metricColors = {
  no: 'var(--danger)', history: 'var(--violet)',
  layers: 'var(--accent)', list: 'var(--accent)', book: 'var(--accent)',
  yes: 'var(--teal)', medal: 'var(--violet)', watch: 'var(--amber)',
}

export function Metric({ icon, label, value, hint }: {
  icon: keyof typeof metricColors; label: string; value: string | number | null; hint?: string
}) {
  return <div data-re-tip={hint} tabIndex={hint ? 0 : undefined} aria-description={hint}>
    <dt><span style={{ color: metricColors[icon] }}><Icon name={icon} size={18} /></span>{label}</dt>
    <dd>{value ?? '—'}{(icon === 'watch' || icon === 'history') && value != null && <small> ms</small>}</dd>
  </div>
}

export function Loading({ t, view = 'dashboard' }: { t: Translate; view?: Tab | 'detail' }) {
  const metrics = view === 'dashboard' ? 6 : view === 'report' ? 4 : monitorTabs.some(tab => tab === view) ? 5 : 0
  return <div role="status" className="re-loading" aria-label={t('loading')} data-view={view}>
    {!!metrics && <div className="re-loading-metrics">{Array.from({ length: metrics }, (_, i) => <i key={i} />)}</div>}
    {view === 'dashboard' ? <div className="re-loading-charts"><i /><i /><i /></div> :
      Array.from({ length: 6 }, (_, i) => <div key={i}><i />{view !== 'detail' && <><i /><i /></>}</div>)}
  </div>
}

// Scroll the popup alone. scrollIntoView may also move the dialog or the host.
export function revealOption(menu: HTMLElement | null, selector: string) {
  const row = menu?.querySelector<HTMLElement>(selector)
  if (!menu || !row) return
  const top = row.offsetTop, bottom = top + row.offsetHeight
  if (top < menu.scrollTop) menu.scrollTop = top
  else if (bottom > menu.scrollTop + menu.clientHeight) menu.scrollTop = bottom - menu.clientHeight
}

type ElementRef = RefObject<HTMLElement>
export function usePosition(open: boolean, button: ElementRef, layer: ElementRef, align: 'left' | 'right' | 'input' | 'select' | 'hint') {
  useLayoutEffect(() => {
    if (!open) return
    const anchor = button.current, popup = layer.current
    if (!anchor || !popup) return
    const position = () => {
      const r = anchor.getBoundingClientRect()
      const gap = 5, margin = 10
      const above = r.top - gap - margin, below = innerHeight - r.bottom - gap - margin
      if (align === 'input') popup.style.width = r.width + 'px'
      if (align === 'select') {
        const width = Math.min(r.width, innerWidth - margin * 2)
        popup.style.minWidth = width + 'px'
        popup.style.maxWidth = Math.min(Math.max(width, 360), innerWidth - margin * 2) + 'px'
      }
      if (align === 'hint' && anchor.closest('[role="listbox"],.re-pick-list')) {
        // Keep the other choices visible when the menu has room alongside it.
        const width = popup.offsetWidth
        const x = r.left - gap - width >= margin ? r.left - gap - width : r.right + gap
        if (x + width <= innerWidth - margin) {
          popup.style.left = x + 'px'
          popup.style.top = Math.max(margin, Math.min(r.top, innerHeight - margin - popup.offsetHeight)) + 'px'
          return
        }
      }
      const max = align === 'input' || align === 'select' ? 256 : innerHeight * 0.55
      const flip = below < Math.min(popup.scrollHeight + 2, max) && above > below
      popup.style.maxHeight = Math.max(0, Math.min(flip ? above : below, max)) + 'px'
      const x = align === 'right' || align === 'select' ? r.right - popup.offsetWidth : r.left
      popup.style.left = Math.max(margin, Math.min(innerWidth - popup.offsetWidth - margin, x)) + 'px'
      popup.style.top = (flip ? r.top - gap - popup.offsetHeight : r.bottom + gap) + 'px'
    }
    position()
    const observer = new ResizeObserver(position)
    observer.observe(anchor)
    observer.observe(popup)
    // A scope warning can resize the centered dialog without resizing its trigger.
    const dialog = anchor.closest('[role="dialog"]')
    if (dialog) observer.observe(dialog)
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
    }
  }, [open, align, layer, button])
}

export function useHoverDelay() {
  const timer = useRef<number>()
  const cancel = () => clearTimeout(timer.current)
  useEffect(() => cancel, [])
  return (fn?: () => void, delay = 500) => {
    cancel()
    if (fn) timer.current = window.setTimeout(fn, delay)
  }
}

// Use one timer for all simple hints in this panel. Native titles can pop up
// immediately when moving from one option straight to the next.
export function Hints({ panel }: { panel: ElementRef }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const tip = useRef<HTMLSpanElement>(null)
  const defer = useHoverDelay()
  usePosition(!!anchor, { current: anchor }, tip, 'hint')
  useEffect(() => {
    const root = panel.current!
    const find = (node: EventTarget | null) => node instanceof Element ? node.closest<HTMLElement>('[data-re-tip]') : null
    const hide = () => { defer(); setAnchor(null) }
    const show = (el: HTMLElement | null) => {
      if (!el || !root.contains(el) || !el.dataset.reTip) return
      if (el.hasAttribute('data-re-cut')) {
        const label = el.querySelector('span') ?? el
        if (label.scrollWidth <= label.clientWidth) return
      }
      setAnchor(el)
    }
    const enter = (e: MouseEvent) => {
      const next = find(e.target)
      if (!next || next === find(e.relatedTarget)) return
      hide()
      defer(() => show(next))
    }
    const leave = (e: MouseEvent) => {
      if (find(e.target) !== find(e.relatedTarget)) hide()
    }
    const focus = (e: FocusEvent) => {
      hide()
      if (e.target instanceof Element && e.target.matches(':focus-visible')) show(find(e.target))
    }
    const key = (e: KeyboardEvent) => {
      hide()
      const el = e.target
      if (!(el instanceof Element) || !['ArrowDown','ArrowUp','Home','End','Enter',' '].includes(e.key)) return
      if (el.getAttribute('role') !== 'combobox') return
      defer(() => {
        const id = el.getAttribute('aria-activedescendant')
        if (id) show(document.getElementById(id))
      }, 0)
    }
    root.addEventListener('mouseover', enter)
    root.addEventListener('mouseout', leave)
    root.addEventListener('focusin', focus)
    root.addEventListener('focusout', hide)
    root.addEventListener('pointerdown', hide, true)
    root.addEventListener('keydown', key, true)
    window.addEventListener('scroll', hide, true)
    return () => {
      root.removeEventListener('mouseover', enter)
      root.removeEventListener('mouseout', leave)
      root.removeEventListener('focusin', focus)
      root.removeEventListener('focusout', hide)
      root.removeEventListener('pointerdown', hide, true)
      root.removeEventListener('keydown', key, true)
      window.removeEventListener('scroll', hide, true)
    }
  }, [panel])
  return anchor?.isConnected ? <span ref={tip} role="tooltip" className="re-tooltip re-hint">{anchor.dataset.reTip}</span> : null
}

// Keep the cell's background unchanged. Keyboard focus and tap expose the
// same unabridged text, with a scrollable tooltip for very long passages.
export function Cell({ text, icon, strong }: { text: string; icon?: boolean; strong?: boolean }) {
  const btn = useRef<HTMLButtonElement>(null), tip = useRef<HTMLSpanElement>(null)
  const [waiting, wait] = useState(false)
  const span = useRef<HTMLSpanElement>(null)
  const [open, set] = useState(false)
  const id = useId()
  const show = () => {
    wait(false)
    const el = span.current
    set(!!el && el.scrollWidth > el.clientWidth)
  }
  usePosition(open, btn, tip, 'left')
  const defer = useHoverDelay()
  const hide = () => { defer(); wait(false); set(false) }
  useEffect(hide, [text])
  const active = waiting || open
  useEffect(() => {
    if (!active) return
    const close = (e: Event) => { if (!tip.current?.contains(e.target as Node)) hide() }
    const outside = (e: Event) => { if (!btn.current?.contains(e.target as Node)) close(e) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') hide() }
    window.addEventListener('scroll', close, true)
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('keydown', key)
    }
  }, [active])
  return <span className="re-cell" onMouseEnter={() => { wait(true); defer(show) }}
    onMouseLeave={() => { wait(false); defer(() => set(false), 130) }}>
    <button type="button" ref={btn} className={strong ? 're-strong' : ''} onFocus={show} onClick={show}
      onBlur={hide} aria-describedby={open ? id : undefined}>
      {icon && <Icon name="file" size={15} />}<span ref={span}>{text}</span>
    </button>
    {open && <span id={id} ref={tip} role="tooltip" className="re-tooltip" onMouseDown={e => e.preventDefault()}>{text}</span>}
  </span>
}

type MenuAction = { label: Key; act(): void; danger?: boolean }
export function Menu({ t, name, options }: { t: Translate; name: string; options: MenuAction[] }) {
  const [open, set] = useState(false)
  const btn = useRef<HTMLButtonElement>(null), list = useRef<HTMLDivElement>(null)
  usePosition(open, btn, list, 'right')
  const close = () => { set(false); btn.current?.focus({ preventScroll: true }) }
  useEffect(() => {
    if (!open) return
    list.current?.querySelector('button')?.focus({ preventScroll: true })
    const outside = (e: Event) => {
      const node = e.target as Node
      if (!btn.current?.contains(node) && !list.current?.contains(node)) set(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    window.addEventListener('scroll', outside, true)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      window.removeEventListener('scroll', outside, true)
    }
  }, [open])
  if (!options.length) return null
  return <>
    <button className="re-icon" ref={btn} type="button" aria-label={t('actions') + ' · ' + name}
      aria-haspopup="menu" aria-expanded={open} onClick={() => set(!open)}>
      <Icon name="more" size={19} />
    </button>
    {open && <div className="re-popup re-menu" ref={list} role="menu" onKeyDown={e => {
      if (e.key === 'Escape') { e.preventDefault(); close() }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const buttons = [...e.currentTarget.querySelectorAll('button')]
        const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
        buttons[(current + (e.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length].focus()
      }
    }}>
      {options.map(({ label, act, danger }) => <button key={label} type="button" role="menuitem"
        className={danger ? 're-danger' : ''} onClick={() => { close(); act() }}>{t(label)}</button>)}
    </div>}
  </>
}

export function Search({ value, set, label, t }: { value: string; set(x: string): void; label: string; t: Translate }) {
  const input = useRef<HTMLInputElement>(null)
  return <div className="re-search">
    <Icon name="search" />
    <input ref={input} value={value} maxLength={1000} aria-label={label} placeholder={label}
      onChange={e => set(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') set('') }} />
    {value && <button type="button" className="re-icon" aria-label={t('clear')} onClick={() => { set(''); input.current?.focus() }}>
      <Icon name="close" size={14} /></button>}
  </div>
}

interface SelectProps<T extends string | number> {
  label: string
  icon?: keyof typeof icons
  value: T
  options: { id: T; name: string; description?: string }[]
  multiple?: { values: readonly T[]; display: string }
  onChange(value: NoInfer<T>): void
}

export function Select<T extends string | number>({ label, icon, value, options, multiple, onChange }: SelectProps<T>) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null), list = useRef<HTMLSpanElement>(null)
  const [cursor, setCursor] = useState<T | null>(null)
  const selected = options.find(item => item.id === value) ?? options[0]
  const active = options.find(item => item.id === cursor) ?? selected
  const display = multiple?.display ?? selected?.name
  const checked = (id: T) => multiple ? multiple.values.includes(id) : id === value
  const open = cursor !== null && !!active
  usePosition(open, trigger, list, 'select')
  useLayoutEffect(() => {
    revealOption(list.current, '[data-active]')
  }, [open, active?.id, options.length])
  useEffect(() => {
    if (!open) return
    const outside = (e: Event) => {
      const node = e.target as Node
      if (!list.current?.contains(node) && !trigger.current?.contains(node)) setCursor(null)
    }
    document.addEventListener('pointerdown', outside, true)
    window.addEventListener('scroll', outside, true)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('scroll', outside, true)
    }
  }, [open])
  function choose(next: T) {
    if (!multiple) setCursor(null)
    if (multiple || value !== next) onChange(next)
  }
  function navigate(e: ReactKeyEvent<HTMLButtonElement>) {
    if (e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || !selected) return
    if (e.key === 'Escape' && open) setCursor(null)
    else if (e.key === 'Enter' || e.key === ' ') {
      if (open) choose(active.id)
      else setCursor(selected.id)
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const delta = e.key === 'ArrowDown' ? 1 : -1
      const next = (options.indexOf(active) + delta + options.length) % options.length
      setCursor(open ? options[next].id : selected.id)
    } else if (e.key === 'Home' || e.key === 'End') {
      setCursor(options[e.key === 'Home' ? 0 : options.length - 1].id)
    } else return
    e.preventDefault()
    e.stopPropagation()
  }
  return <span className="re-select">
    <button type="button" ref={trigger} role="combobox" aria-label={label} disabled={!selected}
      aria-expanded={open} aria-controls={open ? id : undefined} aria-haspopup="listbox"
      aria-activedescendant={open ? id + '-' + active.id : undefined}
      data-re-tip={open ? undefined : selected?.description ?? display} data-re-cut={selected?.description ? undefined : ''}
      aria-description={active?.description} onKeyDown={navigate} onBlur={() => setCursor(null)}
      onClick={e => { e.currentTarget.focus({ preventScroll: true }); setCursor(open ? null : selected.id) }}>
      {icon && <Icon name={icon} />}
      <span>{display}</span>
      <Icon name="down" size={14} />
    </button>
    {open && <span className="re-popup re-choices" ref={list} role="listbox" id={id}
      aria-multiselectable={multiple ? true : undefined}
      aria-label={label} onMouseDown={e => e.preventDefault()}>
      {options.map(item => <span key={item.id} id={id + '-' + item.id} role="option"
        data-re-tip={item.description ?? item.name} data-re-cut={item.description ? undefined : ''} aria-label={item.description}
        aria-selected={checked(item.id)} data-active={item.id === active.id || undefined}
        onMouseMove={() => setCursor(item.id)} onClick={e => { e.preventDefault(); choose(item.id) }}>
        <span>{item.name}</span>
        {checked(item.id) && <Icon name="check" size={14} />}
      </span>)}
    </span>}
  </span>
}

interface PagerProps {
  t: Translate; total: number; page: number; size: number; to(page: number): void; resize(size: number): void
}
export function Pager({ t, total, page, size, to, resize }: PagerProps) {
  const pages = Math.max(1, Math.ceil(total / size))
  const start = Math.max(1, Math.min(page - 2, pages - 4))
  return <footer className="re-pager">
    <span>{t('rows', { count: total })}</span>
    <Select value={size} label={t('size', { count: size })} onChange={resize}
      options={[10, 20, 50, 100].map(id => ({ id, name: t('size', { count: id }) }))} />
    <nav aria-label={t('page')}>
      <button aria-label={t('previous')} disabled={page <= 1} onClick={() => to(page - 1)}><Icon name="previous" /></button>
      {Array.from({ length: Math.min(pages, 5) }, (_, i) => i + start).map(n =>
        <button key={n} aria-current={page === n ? 'page' : undefined} onClick={() => to(n)}>{n}</button>)}
      <button aria-label={t('next')} disabled={page >= pages} onClick={() => to(page + 1)}><Icon name="next" /></button>
    </nav>
  </footer>
}
