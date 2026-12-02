import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import type { DataTranslate } from './locales.ts'

interface SessionDeleteDialogProps {
  title: string
  trigger: HTMLButtonElement
  allowed: boolean
  busy: boolean
  t: DataTranslate
  onClose(): void
  onConfirm(): void
  onMissingTrigger(): void
  children?: ReactNode
}

/** Keep focus inside the destructive confirmation and restore focus after it closes. */
export function SessionDeleteDialog({ title, trigger, allowed, busy, t, onClose, onConfirm, onMissingTrigger, children }: SessionDeleteDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  const detailsId = useId()

  useLayoutEffect(() => {
    const element = dialog.current
    if (!element) return
    element.showModal()
    cancel.current?.focus()
    return () => {
      element.close()
      queueMicrotask(() => {
        if (element.open) return
        if (trigger.isConnected && !trigger.disabled) trigger.focus()
        else onMissingTrigger()
      })
    }
  }, [trigger, onMissingTrigger])

  return <dialog ref={dialog} className="dm-delete-dialog" role="alertdialog" aria-labelledby={titleId}
    aria-describedby={detailsId} onCancel={event => { event.preventDefault(); if (!busy) onClose() }}>
    <h2 id={titleId}>{t('deleteConfirmTitle')}</h2>
    <div id={detailsId} className="dm-delete-details">
      <p>{t('deleteConfirmHistory', { title })}</p>
      <p>{t('deleteConfirmFiles')}</p>
    </div>
    <div className="dm-delete-dialog-actions">
      <button ref={cancel} type="button" aria-disabled={busy} onClick={() => { if (!busy) onClose() }}>{t('cancel')}</button>
      <button type="button" className="dm-delete-confirm" aria-disabled={busy || !allowed}
        onClick={() => { if (!busy && allowed) onConfirm() }}>{t(busy ? 'deleting' : 'delete')}</button>
    </div>
    {children}
  </dialog>
}
