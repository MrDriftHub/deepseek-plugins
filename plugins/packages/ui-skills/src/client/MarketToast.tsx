import { useEffect, useState } from 'react'
import { Toast } from '../../../../shared/client/Toast.js'
import type { MarketKey, MarketTranslate } from './locales.ts'

export interface MarketNotice {
  key: MarketKey
  error?: true
}

export function useMarketToast() {
  const [notice, setNotice] = useState<MarketNotice>()
  useEffect(() => {
    if (!notice) return
    const timeout = window.setTimeout(() => setNotice(undefined), 4000)
    return () => window.clearTimeout(timeout)
  }, [notice])
  return [notice, setNotice] as const
}

export function MarketToast({ notice, t }: { notice?: MarketNotice; t: MarketTranslate }) {
  if (!notice) return null
  return <Toast text={t(notice.key)} tone={notice.error ? 'error' : 'success'} />
}
