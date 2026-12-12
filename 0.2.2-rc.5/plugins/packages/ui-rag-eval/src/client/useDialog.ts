import { useEffect, useId, useRef, type KeyboardEvent } from 'react'

export function useDialog(close: () => void, busy: boolean) {
  const id = useId()
  const form = useRef<HTMLFormElement>(null)
  const pending = useRef<AbortController>()
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    form.current?.querySelector<HTMLElement>('input:enabled, button[role="combobox"], [data-cancel]')?.focus()
    return () => { pending.current?.abort(); before?.focus({ preventScroll: true }) }
  }, [])
  function trap(e: KeyboardEvent<HTMLFormElement>) {
    if (e.key === 'Escape' && !busy) { e.stopPropagation(); close() }
    if (e.key !== 'Tab') return
    const controls = [...e.currentTarget.querySelectorAll<HTMLElement>('button:enabled, input:enabled, textarea:enabled, summary')]
    const first = controls[0], last = controls[controls.length - 1]
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus() }
    if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus() }
  }

  return { id, form, pending, trap }
}
