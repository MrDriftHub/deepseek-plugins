import { useCallback, useRef, useState } from 'react'
import { Toast, IconWarningOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'

export function useModelFormToast() {
  const sequence = useRef(0)
  const [notice, setNotice] = useState<{ id: number; message: string; kind: 'error' | 'success' }>()
  const notify = useCallback((message?: string, kind: 'error' | 'success' = 'error') => {
    setNotice(message ? { id: ++sequence.current, message, kind } : undefined)
  }, [])

  const success = notice?.kind === 'success'
  const toast = notice ? (
    <Toast key={notice.id} text={notice.message} tone={success ? 'success' : undefined} icon={<IconWarningOutlineRegular />}
      holdMs={4000} onDone={() => setNotice(undefined)} />
  ) : null
  return [toast, notify] as const
}
