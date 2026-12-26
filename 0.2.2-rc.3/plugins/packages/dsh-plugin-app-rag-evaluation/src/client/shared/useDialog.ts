import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { Fault, request, type Body } from './api'
import type { Key, Translate } from './locales'

export interface DialogProps {
  t: Translate
  close(): void
  success(id?: string): void
  notify(key: Key): void
}

export function useModal(close: () => void, busy = false) {
  const id = useId()
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    form.current?.querySelector<HTMLElement>('input:enabled, button[role="combobox"], [data-cancel]')?.focus()
    return () => before?.focus({ preventScroll: true })
  }, [])
  function trap(e: KeyboardEvent<HTMLFormElement>) {
    if (e.key === 'Escape' && !busy) { e.stopPropagation(); close() }
    if (e.key !== 'Tab') return
    const controls = [...e.currentTarget.querySelectorAll<HTMLElement>('button:enabled, input:enabled, textarea:enabled, summary')]
    const first = controls[0], last = controls[controls.length - 1]
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus() }
    if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus() }
  }

  return { id, form, trap }
}

export function useDialog({ close, success, notify }: DialogProps, locked = false) {
  const [sending, setSending] = useState(false)
  const busy = sending || locked
  const modal = useModal(close, busy)
  const pending = useRef<AbortController>()
  useEffect(() => () => pending.current?.abort(), [])

  async function send(body: Body, fallback: Key) {
    if (busy || pending.current) return
    const ctl = new AbortController()
    pending.current = ctl
    setSending(true)
    try {
      const result = await request<{ id?: string }>(body, ctl.signal)
      if (!ctl.signal.aborted) success(result?.id)
    } catch (error) {
      if (!ctl.signal.aborted) notify(error instanceof Fault && error.key !== 'unavailable' ? error.key : fallback)
    } finally {
      pending.current = undefined
      if (!ctl.signal.aborted) setSending(false)
    }
  }
  return { ...modal, busy, send }
}
