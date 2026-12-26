/**
 * 主题模式侦测 Hook：监听 DSH 宿主的明暗主题切换（属性/类名变更 + 系统偏好），
 * 让 React 侧的图表在主题变化时重新 enrich + setOption，而不是继续沿用旧配色。
 * @module dsh-db/client/useThemeMode
 */

import { useEffect, useState } from 'react'
import { isDarkTheme } from './theme.js'

export function useThemeMode(): boolean {
  const [isDark, setIsDark] = useState<boolean>(() => isDarkTheme())

  useEffect(() => {
    if (typeof document === 'undefined') return

    const sync = () => setIsDark(isDarkTheme())
    sync()

    const observer = new MutationObserver(sync)
    const targets = [document.documentElement, document.body].filter(Boolean) as HTMLElement[]
    for (const target of targets) {
      observer.observe(target, { attributes: true, attributeFilter: ['data-ds-dark-theme', 'data-theme', 'data-color-scheme', 'class'] })
    }

    const media = window.matchMedia?.('(prefers-color-scheme: dark)')
    media?.addEventListener?.('change', sync)

    return () => {
      observer.disconnect()
      media?.removeEventListener?.('change', sync)
    }
  }, [])

  return isDark
}
