import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import type { MarketKey, MarketTranslate } from '../i18n/messages.ts'

/** A themed, single-choice control for the Skills toolbar. */
export function MarketSelect<T extends string | number>({ label, value, options, onChange, t }: {
  label: string
  value: T
  options: ReadonlyArray<readonly [T, MarketKey]>
  onChange(value: T): void
  t: MarketTranslate
}) {
  const id = useId()
  const seat = useRef<HTMLSpanElement>(null)
  const [active, setActive] = useState<number>()
  const open = active !== undefined
  const selected = Math.max(0, options.findIndex(([key]) => key === value))
  const optionId = (index: number) => `${id}-option-${index}`

  useEffect(() => {
    if (!open) return
    const dismissOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !seat.current?.contains(event.target)) setActive(undefined)
    }
    document.addEventListener('pointerdown', dismissOutside, true)
    return () => document.removeEventListener('pointerdown', dismissOutside, true)
  }, [open])

  function choose(index: number) {
    const option = options[index]
    if (!option) return
    onChange(option[0])
    setActive(undefined)
  }

  function navigate(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        event.preventDefault()
        const offset = event.key === 'ArrowDown' ? 1 : -1
        setActive(active === undefined ? selected : (active + offset + options.length) % options.length)
        return
      }
      case 'Home':
      case 'End':
        if (!open) return
        event.preventDefault()
        setActive(event.key === 'Home' ? 0 : options.length - 1)
        return
      case 'Enter':
      case ' ':
        if (active === undefined) return
        event.preventDefault()
        choose(active)
        return
      case 'Escape':
        if (!open) return
        event.preventDefault()
        event.stopPropagation()
        setActive(undefined)
        return
    }
    if (event.key.length === 1) {
      const next = options.findIndex(([, key]) => t(key).toLocaleLowerCase().startsWith(event.key.toLocaleLowerCase()))
      if (next === -1) return
      event.preventDefault()
      setActive(next)
    }
  }

  return <div className="dsh-market-sort">
    <span className="dsh-market-filter-label" id={`${id}-label`}>{label}</span>
    <span ref={seat} className="dsh-market-select-seat">
      <button type="button" className="dsh-market-select-trigger" role="combobox"
        aria-labelledby={`${id}-label`} aria-haspopup="listbox" aria-expanded={open}
        aria-controls={open ? `${id}-list` : undefined}
        aria-activedescendant={active === undefined ? undefined : optionId(active)}
        onBlur={() => setActive(undefined)} onKeyDown={navigate} onClick={event => {
          event.currentTarget.focus({ preventScroll: true })
          setActive(open ? undefined : selected)
        }}>
        <span className="dsh-market-select-value">
          {options.map(([key, name], index) => <span key={key} aria-hidden={index === selected ? undefined : true}>{t(name)}</span>)}
        </span>
        <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4"
          strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 8 5 5 5-5" /></svg>
      </button>
      {open && <span className="dsh-market-select-list" role="listbox" id={`${id}-list`}
        aria-labelledby={`${id}-label`} onMouseDown={event => event.preventDefault()}>
        {options.map(([key, name], index) => <span key={key} id={optionId(index)} role="option"
          className="dsh-market-select-option" aria-selected={index === selected}
          data-active={index === active || undefined} onMouseEnter={() => setActive(index)} onClick={() => choose(index)}>
          {t(name)}
          {index === selected && <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor"
            strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m4 10 4 4 8-8" /></svg>}
        </span>)}
      </span>}
    </span>
  </div>
}
