/** Share the latest notice between the settings and composer entries of this plugin. */
import { createElement, useSyncExternalStore } from 'react'
import { Toast, IconInfoOutlineRegular, IconWarningOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'

type Notice = { id: number; text: string; tone: 'info' | 'error' | 'success' }
let current: Notice | undefined
let sequence = 0
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function showNotice(text: string, tone: Notice['tone']): void {
  if (!text) return
  current = { id: ++sequence, text, tone }
  for (const listener of listeners) listener()
}

export function dismissNotice(): void {
  current = undefined
  for (const listener of listeners) listener()
}

export function NoticeOverlay() {
  const notice = useSyncExternalStore(subscribe, () => current)
  if (!notice) return null
  return createElement(Toast, {
    key: notice.id,
    text: notice.text,
    ...(notice.tone === 'success' ? { tone: 'success' } : {
      icon: createElement(notice.tone === 'error' ? IconWarningOutlineRegular : IconInfoOutlineRegular),
    }),
    onDone: dismissNotice,
  })
}
