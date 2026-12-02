/**
 * A dropdown that follows the Host's own menu surface: a bordered pill with the
 * current value, a chevron, and a panel of options.
 * @module prompt-enhancer/client/Picker
 */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement } from 'react'

/** One selectable row. */
export interface PickerOption {
  readonly value: string
  readonly label: string
}

/** Props of the picker. */
export interface PickerProps {
  readonly id: string
  readonly value: string
  readonly options: readonly PickerOption[]
  readonly onChange: (value: string) => void
  readonly disabled?: boolean
  readonly ariaLabel: string
  /** Text shown if the current value is absent from the options. */
  readonly fallbackLabel?: string
}

/**
 * The toggle's caret.
 * @returns the caret glyph.
 */
function Caret() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true" className="dpe-picker-caret">
      <path d="M4 6.5l4 4 4-4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/**
 * Render one dropdown.
 * @param props - current value, options, change callback, and disabled state.
 * @returns the pill and its option panel.
 */
export function Picker({ id, value, options, onChange, disabled = false, ariaLabel, fallbackLabel }: PickerProps): ReactElement {
  const [open, setOpen] = useState(false)
  const wrapper = useRef<HTMLSpanElement | null>(null)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const selected = options.find(option => option.value === value)
  const listId = id + '-options'

  useEffect(() => {
    if (!open) return
    if (disabled) {
      setOpen(false)
      return
    }
    const scope = wrapper.current
    if (scope === null) return
    const close = (event: Event): void => {
      if (!(event instanceof PointerEvent)) return
      if (event.target instanceof Node && scope.contains(event.target)) return
      setOpen(false)
    }
    const focusLeft = (event: FocusEvent): void => {
      if (event.relatedTarget instanceof Node && scope.contains(event.relatedTarget)) return
      setOpen(false)
    }
    const firstOption = scope.querySelector<HTMLButtonElement>('[role="option"][aria-selected="true"]')
      ?? scope.querySelector<HTMLButtonElement>('[role="option"]')
    firstOption?.focus()
    document.addEventListener('pointerdown', close)
    scope.addEventListener('focusout', focusLeft)
    return () => {
      document.removeEventListener('pointerdown', close)
      scope.removeEventListener('focusout', focusLeft)
    }
  }, [open, disabled])

  const handleKey = (event: KeyboardEvent<HTMLSpanElement>): void => {
    if (!open) {
      if (!disabled && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
        event.preventDefault()
        setOpen(true)
      }
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      trigger.current?.focus()
      return
    }
    const rows = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]'))
    const current = rows.findIndex(row => row === document.activeElement)
    switch (event.key) {
      case 'Home': rows[0]?.focus(); break
      case 'End': rows.at(-1)?.focus(); break
      case 'ArrowDown': rows[Math.min(current + 1, rows.length - 1)]?.focus(); break
      case 'ArrowUp': rows[Math.max(current - 1, 0)]?.focus(); break
      default: return
    }
    event.preventDefault()
  }

  return (
    <span className="dpe-picker" ref={wrapper} onKeyDown={handleKey}>
      <button
        ref={trigger}
        id={id}
        type="button"
        className="dpe-picker-button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        disabled={disabled}
        onClick={() => { setOpen(current => !current) }}
      >
        <span className="dpe-picker-value">{selected?.label ?? fallbackLabel ?? ''}</span>
        <Caret />
      </button>
      {open && !disabled && (
        <span id={listId} className="dpe-picker-menu" role="listbox" aria-label={ariaLabel}>
          {options.map(option => (
            <button
              key={option.value}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={option.value === value}
              className="dpe-picker-item"
              data-selected={option.value === value ? 'true' : undefined}
              onClick={() => {
                setOpen(false)
                trigger.current?.focus()
                onChange(option.value)
              }}
            >
              <span className="dpe-picker-item-label">{option.label}</span>
            </button>
          ))}
        </span>
      )}
    </span>
  )
}
