import { useEffect, useRef, useState } from 'react'
import { requestFailureKey } from '../api/request'
import { showNotice } from '../components/notice'
import type { Translate } from '../locales/messages'

export function useSettings<T extends object, R extends {value: T}>(
  request: (signal: AbortSignal, changes?: Partial<T>) => Promise<R>, t: Translate,
) {
  const [saved, setSaved] = useState<R | undefined>(undefined)
  const [form, setForm] = useState<T | undefined>(undefined)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const lifetime = useRef<AbortController | null>(null)
  const retry = () => setAttempt(previous => previous + 1)
  useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    setError('')
    void request(controller.signal).then(result => {
      if (!controller.signal.aborted) { setSaved(result); setForm(result.value) }
    }, reason => {
      if (!controller.signal.aborted) setError(t(requestFailureKey(reason, 'settings.unavailable')))
    })
    return () => controller.abort()
  }, [request, attempt])

  const changes: Partial<T> = {}
  if (form && saved) for (const key of Object.keys(form) as (keyof T)[]) {
    if (JSON.stringify(form[key]) !== JSON.stringify(saved.value[key])) changes[key] = form[key]
  }
  const changed = Object.keys(changes).length !== 0
  async function save() {
    const signal = lifetime.current?.signal
    if (!signal || signal.aborted || busy || !changed) return
    setBusy(true)
    try {
      const accepted = await request(signal, changes)
      if (!signal.aborted) {
        setSaved(accepted)
        setForm(accepted.value)
        showNotice(t('settings.saved'), 'success')
      }
    } catch (reason) {
      if (!signal.aborted) showNotice(t(requestFailureKey(reason, 'settings.failed')), 'error')
    } finally {
      if (!signal.aborted) setBusy(false)
    }
  }
  const change = (patch: Partial<T>) => setForm(current => current && { ...current, ...patch })
  return { saved, form, change, error, busy, retry, changed, save, cancel: () => setForm(saved?.value) }
}
