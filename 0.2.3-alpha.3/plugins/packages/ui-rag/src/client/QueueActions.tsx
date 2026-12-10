import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { ImportJob } from './api'
import { AnchoredPopup } from './AnchoredPopup'

export type UploadAction = 'retry' | 'up' | 'down' | 'remove'

export function QueueActions({ job, busy, run }: {
  job: ImportJob; busy: boolean; run: (action: UploadAction) => void
}) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const id = useId()
  const close = useCallback(() => setOpen(false), [])
  const options: [UploadAction, string, boolean][] = []
  if (job.status === 'failed') options.push(['retry', '重试', job.canRetry])
  if (job.status !== 'processing') options.push(['up', '上移', job.canMoveUp], ['down', '下移', job.canMoveDown])
  options.push(['remove', '移除', true])

  useLayoutEffect(() => {
    if (open) menu.current?.querySelector<HTMLButtonElement>('button:enabled')?.focus({ preventScroll: true })
  }, [open])
  useEffect(() => {
    if (!open) return
    const outside = (e: Event) => {
      if (!menu.current?.contains(e.target as Node) && !trigger.current?.contains(e.target as Node)) close()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside, true)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside, true)
    }
  }, [open, close])
  return <>
    <button type="button" className="uir-queue-trigger" ref={trigger} aria-label={job.name + '的操作'}
      aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} disabled={busy}
      onClick={() => setOpen(!open)} onKeyDown={(e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true) }
      }}>
      操作
      <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d={open ? 'm3 10 5-5 5 5' : 'm3 6 5 5 5-5'} stroke="currentColor" strokeWidth="1.5" />
      </svg>
    </button>
    {open && trigger.current && <AnchoredPopup anchor={trigger.current} align="end" className="uir-action-popup" onHide={close}>
      <div role="menu" ref={menu} id={id} aria-label={job.name + '的操作'} onKeyDown={(e) => {
        if (e.key === 'Escape' || e.key === 'Tab') {
          close()
          trigger.current?.focus({ preventScroll: true })
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation() }
          return
        }
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
        e.preventDefault()
        const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'))
        const step = e.key === 'ArrowUp' ? -1 : 1
        const at = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 :
          (items.indexOf(document.activeElement as HTMLButtonElement) + step + items.length) % items.length
        items[at]?.focus({ preventScroll: true })
      }}>
        {options.map(([key, text, enabled]) => <button key={key} type="button" role="menuitem"
          tabIndex={-1} disabled={!enabled} data-action={key} onClick={() => {
            close()
            trigger.current?.focus({ preventScroll: true })
            run(key)
          }}>{text}</button>)}
      </div>
    </AnchoredPopup>}
  </>
}
