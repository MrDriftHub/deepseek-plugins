/** Plugin feedback that can outlive an opened panel or dialog. */
import type { ReactNode } from 'react'
import { Toast } from '../../../../../shared/client/Toast.js'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { PluginManagerFace } from './manager-store.ts'
import { noticeText, noticeTone } from './presentation.ts'

/** The controller's shared notice source and dismissal action. */
export type PluginRefreshToastFace = Pick<PluginManagerFace, 'dismissNotice'> & {
  hooks: Pick<PluginManagerFace['hooks'], 'pluginManager'>
}

/** Render inputs bound from the shared controller and plugin dictionary. */
export type PluginRefreshToastProps = InjectFace<PluginRefreshToastFace> & PropsLocale<'pluginManager'>

/**
 * Display refresh failures and installation feedback in the shell.
 * @param props - shared notice hook, dismissal action, and locale seat.
 * @returns the shared feedback toast, or null for notices rendered by the panel.
 */
export function PluginRefreshToast({ usePluginManager, dismissNotice, t }: PluginRefreshToastProps): ReactNode {
  const notice = usePluginManager(state => state.notice)
  if (notice?.kind !== 'refresh-failed' && notice?.kind !== 'archive-upload' && notice?.kind !== 'install-failed') return null
  const text = noticeText(notice, t)
  return (
    <Toast
      key={notice.seq}
      text={text}
      tone={noticeTone(notice)}
      holdMs={Math.min(8_000, Math.max(4_000, text.length * 80))}
      onDone={dismissNotice}
    />
  )
}
