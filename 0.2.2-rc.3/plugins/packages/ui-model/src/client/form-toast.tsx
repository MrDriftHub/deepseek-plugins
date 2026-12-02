import { useCallback, useEffect, useState } from 'react'
import { Toast } from '../../../../shared/client/Toast.js'

export function useModelFormToast() {
  const [notice, setNotice] = useState<{ message: string; kind: 'error' | 'success' }>()

  useEffect(() => {
    if (!notice) return
    const timeout = window.setTimeout(() => setNotice(undefined), 5000)
    return () => window.clearTimeout(timeout)
  }, [notice])

  const notify = useCallback((message?: string, kind: 'error' | 'success' = 'error') => {
    setNotice(message ? { message, kind } : undefined)
  }, [])

  const success = notice?.kind === 'success'
  const toast = notice ? (
    <Toast text={notice.message} tone={success ? 'success' : 'error'} />
  ) : null
  return [toast, notify] as const
}
