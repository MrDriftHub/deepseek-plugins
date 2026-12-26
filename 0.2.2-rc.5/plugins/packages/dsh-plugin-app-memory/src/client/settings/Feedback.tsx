import { useCallback, useRef, useState } from 'react'
import { Toast, IconWarningOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'

type Notify = (message: string, success?: boolean) => void

export function useFeedback() {
  const seq = useRef(0)
  const [info, set] = useState<{ key: number; text: string; success: boolean }>()
  const notify: Notify = useCallback((text, success = false) => {
    set(text ? { key: ++seq.current, text, success } : undefined)
  }, [])
  const toast = info && (
    <Toast
      key={info.key}
      text={info.text}
      tone={info.success ? 'success' : undefined}
      icon={info.success ? undefined : <IconWarningOutlineRegular />}
      onDone={() => set(current => current?.key === info.key ? undefined : current)}
    />
  )
  return { notify, toast }
}
