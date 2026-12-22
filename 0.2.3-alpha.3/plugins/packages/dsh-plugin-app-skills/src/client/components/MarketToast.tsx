import { useCallback, useRef, useState } from 'react'
import { Toast, IconWarningOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { MarketKey, MarketTranslate } from '../i18n/messages.ts'

export interface MarketNotice {
  key: MarketKey
  error?: true
}

export function useMarketToast(t: MarketTranslate) {
  const sequence = useRef(0)
  const [notice, set] = useState<MarketNotice & { id: number }>()
  const setNotice = useCallback((value?: MarketNotice) => {
    set(value && { ...value, id: ++sequence.current })
  }, [])
  const toast = notice && (
    <Toast key={notice.id} text={t(notice.key)} tone={notice.error ? undefined : 'success'}
      icon={<IconWarningOutlineRegular />} onDone={() => set(undefined)} />
  )
  return [toast, setNotice] as const
}
