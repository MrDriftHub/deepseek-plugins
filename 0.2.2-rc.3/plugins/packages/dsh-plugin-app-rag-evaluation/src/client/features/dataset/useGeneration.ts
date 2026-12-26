import { useEffect, useRef, useState } from 'react'
import { Fault, request, type Named } from '../../shared/api'
import type { Key } from '../../shared/locales'

export interface BatchInput {
  libraryId: string; document: Named; count: number; provider: string; model: string; prompt?: string
}
export interface Preview {
  libraryId: string; document: Named; used: number; total: number
  items: { query: string; chunkId: string; expected: string }[]
}
type Job = { id: string; count: number } & (
  { status: 'running' } | { status: 'ready'; made: number } | { status: 'failed'; error: Key }
)
type Notify = (key: Key, count?: number) => void
const reason = (e: unknown) => e instanceof Fault ? e.key : 'unavailable'

// This hook lives above all four tabs. Only the server owns the model call.
// Closing a modal or replacing the page never cancels a submitted batch.
export function useGeneration(notify: Notify, enabled: boolean) {
  const [job, setJob] = useState<Job | null>()
  const [lastInput, remember] = useState<BatchInput>()
  const [busy, setBusy] = useState(false)
  const [revision, refresh] = useState(0)
  const lastToast = useRef<string>()
  const current = useRef(0)
  const watching = useRef<string>()
  const sync = () => refresh(n => n + 1)

  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    const version = current.current
    const live = () => !controller.signal.aborted && version === current.current
    let timer: number | undefined
    let pending = false, offline = false
    async function poll() {
      if (pending || !live() || document.hidden) return
      pending = true
      clearTimeout(timer)
      try {
        const { job: next } = await request<{ job: Job | null }>({ action: 'generation' }, controller.signal)
        if (!live()) return
        offline = false
        if (!next && watching.current) notify('batchInterrupted')
        watching.current = next?.status === 'running' ? next.id : undefined
        setJob(next)
        if (next?.status === 'running') {
          timer = window.setTimeout(poll, 1300)
        } else if (next && next.id !== lastToast.current && !document.hidden) {
          lastToast.current = next.id
          if (next.status === 'ready') notify('batchReady', next.made)
          else notify(next.error === 'unavailable' ? 'batchFailed' : next.error)
        }
      } catch (err) {
        if (!live()) return
        if (!offline) notify('batchStatusError')
        offline = true
        if (!(err instanceof Fault && ['denied', 'login'].includes(err.key)))
          timer = window.setTimeout(poll, 5000)
      } finally { pending = false }
    }
    void poll()
    document.addEventListener('visibilitychange', poll)
    return () => {
      controller.abort()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', poll)
    }
  }, [revision, notify, enabled])

  function reset() {
    current.current++
    watching.current = undefined
    setJob(null)
    remember(undefined)
    sync()
  }

  async function start(input: BatchInput) {
    if (busy || (job && job.status !== 'failed')) return
    current.current++
    setBusy(true)
    remember(input)
    const { libraryId, document, count, provider, model } = input
    try {
      if (job) await request({ action: 'dismissGeneration', jobId: job.id })
      const { id } = await request<{ id: string }>({
        action: 'generate', background: true, libraryId, documentId: document.id, count, provider, model, prompt: input.prompt,
      })
      watching.current = id
      setJob({ id, count, status: 'running' })
    } catch (error) {
      const key = reason(error)
      notify(key === 'unavailable' ? 'batchFailed' : key)
    } finally { setBusy(false); sync() }
  }

  async function discard() {
    if (busy || !job) return
    setBusy(true)
    try {
      await request({ action: 'dismissGeneration', jobId: job.id })
      reset()
      return true
    } catch (error) {
      notify(reason(error))
      sync()
    } finally { setBusy(false) }
  }
  return { job, lastInput, busy, start, reset, discard, sync }
}
export type Generation = ReturnType<typeof useGeneration>
