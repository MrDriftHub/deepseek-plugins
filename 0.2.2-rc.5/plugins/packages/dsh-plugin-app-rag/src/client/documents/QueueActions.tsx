import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { ImportJob } from '../transport/api'
import type { MenuItem } from '../components/components'
import { AnchoredPopup } from '../components/AnchoredPopup'

export type UploadAction = 'retry' | 'up' | 'down' | 'remove'

export function QueueActions({ job, busy, run }: {
  job: ImportJob; busy: boolean; run: (action: UploadAction) => void
}) {
  const actions: MenuAction[] = []
  if (job.status === 'failed') actions.push({label: '重试', disabled: !job.canRetry, run: () => run('retry')})
  if (job.status !== 'processing') actions.push(
    {label: '上移', disabled: !job.canMoveUp, run: () => run('up')},
    {label: '下移', disabled: !job.canMoveDown, run: () => run('down')},
  )
  actions.push({label: '移除', danger: true, separated: true, run: () => run('remove')})
  return <ActionMenu label={job.name + '的操作'} busy={busy} actions={actions} />
}

interface MenuAction extends MenuItem {
  disabled?: boolean
  separated?: boolean
}

export function ActionMenu({ label, actions, compact = false, busy = false }: {
  label: string; actions: MenuAction[]; compact?: boolean; busy?: boolean
}) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const id = useId()
  const close = useCallback(() => setOpen(false), [])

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
    <button type="button" className={compact ? 'uir-document-actions' : 'uir-queue-trigger'} ref={trigger} aria-label={label}
      aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} disabled={busy}
      onClick={() => setOpen(!open)} onKeyDown={(e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true) }
      }}>
      {compact ? '•••' : <>操作
      <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d={open ? 'm3 10 5-5 5 5' : 'm3 6 5 5 5-5'} stroke="currentColor" strokeWidth="1.5" />
      </svg></>}
    </button>
    {open && trigger.current && <AnchoredPopup anchor={trigger.current} align="end" className="uir-action-popup" onHide={close}>
      <div role="menu" ref={menu} id={id} aria-label={label} onKeyDown={(e) => {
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
        {actions.map((action) => <button key={action.label} type="button" role="menuitem"
          tabIndex={-1} disabled={action.disabled} data-danger={action.danger || undefined}
          data-separated={action.separated || undefined} onClick={() => {
            close()
            trigger.current?.focus({ preventScroll: true })
            action.run()
          }}>{action.label}</button>)}
      </div>
    </AnchoredPopup>}
  </>
}
