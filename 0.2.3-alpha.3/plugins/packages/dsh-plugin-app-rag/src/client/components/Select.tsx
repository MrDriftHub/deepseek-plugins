import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'

import { createPortal } from 'react-dom'

interface SelectOption {
  id: string
  name: string
}

export function Select({
  label,
  fallbackLabel,
  description,
  inline = false,
  disabled = false,
  options,
  value,
  onChange,
}: {
  label: string
  fallbackLabel?: string
  description?: string
  inline?: boolean
  disabled?: boolean
  options: SelectOption[]
  value: string
  onChange: (id: string) => void
}) {
  const listId = useId()
  const root = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [activeId, setActive] = useState<string | null>(null)
  const selected = options.find((o) => o.id === value) || options[0]
  const active = options.find((o) => o.id === activeId) || selected
  const open = !disabled && activeId !== null
  const panel = root.current?.closest<HTMLElement>(inline ? '.uir-page' : '.uir-dialog,.uir-settings,.uir-document-page')

  useLayoutEffect(() => {
    const anchor = root.current,
      menu = list.current
    if (!open || !anchor || !menu) return

    function place() {
      if (!anchor || !menu) return
      const rect = anchor.getBoundingClientRect()
      const bounds = panel?.getBoundingClientRect()
      const top = Math.max(0, bounds?.top ?? 0) + 4
      const bottom = Math.min(document.documentElement.clientHeight, bounds?.bottom ?? Infinity) - 4
      const left = Math.max(4, bounds?.left ?? 0)
      const right = Math.min(document.documentElement.clientWidth - 4, bounds?.right ?? Infinity)
      if (rect.bottom <= top || rect.top >= bottom || rect.right <= left || rect.left >= right) {
        setActive(null)
        return
      }
      const below = bottom - rect.bottom - 4,
        above = rect.top - top - 4
      // Leave the test and save buttons visible when opening a footer menu.
      const preferAbove = !!anchor.closest('.uir-settings-actions')
      const needed = Math.min(menu.scrollHeight + 2, 280)
      const flip = (preferAbove && above >= needed) || (below < needed && above > below)
      menu.dataset.side = flip ? 'above' : 'below'
      menu.style.maxHeight = Math.max(0, Math.min(280, flip ? above : below)) + 'px'
      const availableWidth = Math.max(0, right - left)
      menu.style.maxWidth = (inline ? Math.min(360, availableWidth) : availableWidth) + 'px'
      if (!inline && panel && bounds) {
        menu.style.width = Math.min(rect.width, availableWidth) + 'px'
        menu.style.minWidth = '0'
        menu.style.bottom = 'auto'
        menu.style.left =
          Math.max(left, Math.min(rect.left, right - menu.offsetWidth)) -
          bounds.left -
          panel.clientLeft +
          panel.scrollLeft +
          'px'
        menu.style.top =
          (flip ? rect.top - 4 - menu.offsetHeight : rect.bottom + 4) -
          bounds.top -
          panel.clientTop +
          panel.scrollTop +
          'px'
      } else {
        const x = Math.max(left, Math.min(right, rect.right) - menu.offsetWidth)
        menu.style.left = x - rect.left + 'px'
      }
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(anchor)
    if (panel) observer.observe(panel)
    window.addEventListener('resize', place)
    const onScroll = (event: Event) => {
      if (event.target !== menu) place()
    }
    document.addEventListener('scroll', onScroll, true)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', place)
      document.removeEventListener('scroll', onScroll, true)
    }
  }, [open, options.length, inline, panel])

  useLayoutEffect(() => {
    const menu = list.current
    const item = menu?.querySelector<HTMLElement>('[data-active]')
    if (!menu || !item) return
    const offset = item.offsetTop - menu.scrollTop
    if (offset < 0) menu.scrollTop += offset
    else if (offset + item.offsetHeight > menu.clientHeight)
      menu.scrollTop += offset + item.offsetHeight - menu.clientHeight
  }, [open, active.id])

  useEffect(() => {
    if (!open) return
    function outside(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !root.current?.contains(event.target) &&
        !list.current?.contains(event.target)
      )
        setActive(null)
    }
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  }, [open])

  function choose(id: string) {
    if (id !== value) onChange(id)
    setActive(null)
  }
  function navigate(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey) return
    const index = options.indexOf(active)
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        const delta = event.key === 'ArrowDown' ? 1 : -1
        setActive(open ? options[(index + delta + options.length) % options.length].id : selected.id)
        break
      }
      case 'Home':
      case 'End':
        setActive(options[event.key === 'Home' ? 0 : options.length - 1].id)
        break
      case ' ':
      case 'Enter':
        if (open) choose(active.id)
        else setActive(selected.id)
        break
      case 'Escape':
        if (!open) return
        event.stopPropagation()
        setActive(null)
        break
      default:
        return
    }
    event.preventDefault()
  }

  const menu = open && (
    <div
      ref={list}
      id={listId}
      role="listbox"
      aria-label={label}
      className="uir-scope-list"
      onMouseDown={(event) => event.preventDefault()}
    >
      {options.map((option) => (
        <div
          key={option.id}
          id={listId + '-' + option.id}
          role="option"
          aria-selected={option.id === value}
          data-active={option.id === active.id || undefined}
          onClick={(event) => {
            event.preventDefault()
            choose(option.id)
          }}
          onMouseMove={() => setActive(option.id)}
          title={option.name}
        >
          <span>{option.name}</span>
          {option.id === value && (
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="m2.5 8.5 3 3 8-8"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          )}
        </div>
      ))}
    </div>
  )
  return (
    <div ref={root} className={inline ? 'uir-scope' : 'uir-scope uir-select'}>
      <button
        type="button"
        role="combobox"
        disabled={disabled}
        aria-label={label}
        title={description}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? listId + '-' + active.id : undefined}
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true })
          setActive(open ? null : selected.id)
        }}
        onBlur={() => setActive(null)}
        onKeyDown={navigate}
      >
        <span>{selected.id === value ? selected.name : fallbackLabel ?? selected.name}</span>
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path
            d="m4 6 4 4 4-4"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      {menu && (inline || !panel ? menu : createPortal(menu, panel))}
    </div>
  )
}
