import { useId, useLayoutEffect, useRef } from 'react'
import type { MarketTranslate } from '../i18n/messages.ts'

/** Confirm a destructive skill action and return focus when it closes. */
export function SkillRemovalDialog({ trigger, title, detail, error, confirm, busy, t, onClose, onConfirm }: {
  trigger: HTMLButtonElement; title: string; detail: string; confirm: string; busy: boolean; t: MarketTranslate
  error?: string
  onClose(): void; onConfirm(): void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const initial = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  const detailId = useId()
  useLayoutEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    dialog.showModal()
    initial.current?.focus()
    return () => {
      if (dialog.open) dialog.close()
      queueMicrotask(() => {
        if (trigger.isConnected) trigger.focus()
        else document.querySelector<HTMLInputElement>('[data-skill-marketplace] .dsh-market-search input')?.focus()
      })
    }
  }, [trigger])
  return <dialog ref={ref} className="dsh-market-confirm" aria-labelledby={titleId} aria-describedby={detailId}
    onCancel={event => { event.preventDefault(); if (!busy) onClose() }}>
    <h2 id={titleId}>{title}</h2>
    <p id={detailId}>{detail}</p>
    {error && <p className="dsh-market-error" role="alert">{error}</p>}
    <div className="dsh-market-actions">
      <button ref={initial} className="dsh-market-button" type="button" disabled={busy} onClick={onClose}>{t('cancel')}</button>
      <button className="dsh-market-button dsh-market-danger" type="button" disabled={busy} onClick={onConfirm}>{confirm}</button>
    </div>
  </dialog>
}
