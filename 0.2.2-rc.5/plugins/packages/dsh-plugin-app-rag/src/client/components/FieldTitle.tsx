import { useCallback, useId, useRef, useState, type ReactNode } from 'react'
import { AnchoredPopup } from './AnchoredPopup'

export function FieldTitle({ text, hint }: { text: ReactNode; hint?: string }) {
  const id = useId()
  const ref = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  if (!hint) return <span>{text}</span>
  return <span ref={ref} className="uir-field-title" tabIndex={0}
    aria-describedby={open ? id : undefined}
    onMouseEnter={() => setOpen(true)} onMouseLeave={close} onFocus={() => setOpen(true)} onBlur={close}
    onKeyDown={(event) => {
      if (open && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close() }
    }}>
    {text}
    {open && ref.current && <AnchoredPopup anchor={ref.current} className="uir-hint-popup" onHide={close}>
      <span id={id} role="tooltip">{hint}</span>
    </AnchoredPopup>}
  </span>
}
