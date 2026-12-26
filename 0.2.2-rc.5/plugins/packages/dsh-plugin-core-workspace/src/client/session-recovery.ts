import { createElement, useEffect, useRef, useState } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { Toast, IconWarningTriangleOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'

const unavailableText = { en: 'The workspace execution environment is unavailable.', zh: '暂时无法连接工作区执行环境。' }
const retryText = { en: 'Retry', zh: '重试' }

type RecoveryOverlayProps = PropsRuntime<'shell.overlay'>
type RecoveryProps = Pick<RecoveryOverlayProps, 'useSessionAccess'> & {
  sessionId: SessionId
  resolveText: Context['locale']['resolveText']
}
/** Observe the active conversation through the official layout and session state. */
export function SessionRecoveryOverlay({ usePanelInfo, useSessions, resolveText, ...props }: RecoveryOverlayProps & {
  resolveText: RecoveryProps['resolveText']
}) {
  const isConversation = usePanelInfo(state => state.activePanelId === null)
  const sessionId = useSessions(({ byId }) =>
    Object.values(byId).find(session => (session.retainedBy.mainView ?? 0) > 0 && session.origin !== 'subagent')?.id)
  return !isConversation || sessionId === undefined ? null : createElement(AuthorizedRecovery, {
    key: sessionId, sessionId, resolveText, useSessionAccess: props.useSessionAccess,
  })
}

function AuthorizedRecovery({ useSessionAccess, ...props }: RecoveryProps) {
  const authorized = useSessionAccess(props.sessionId, 'session/follow')
  return authorized ? createElement(SessionRecovery, props) : null
}

function SessionRecovery({ sessionId, resolveText }: Omit<RecoveryProps, 'useSessionAccess'>) {
  const [attempt, setAttempt] = useState(0)
  const [failedAttempt, setFailedAttempt] = useState<number>()
  const retryRequested = useRef(false)

  useEffect(() => {
    const controller = new AbortController()
    async function activate() {
      try {
        const response = await fetch('/session-recovery/v1/activate', {
          method: 'POST', credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
          headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId }),
        })
        if (response.status !== 503 || controller.signal.aborted) return
      } catch {
        if (controller.signal.aborted) return
      }
      retryRequested.current = false
      setFailedAttempt(attempt)
    }
    void activate()
    return () => { controller.abort() }
  }, [sessionId, attempt])

  if (failedAttempt !== attempt) return null
  return createElement(Toast, {
    key: attempt,
    text: resolveText(unavailableText),
    icon: createElement(IconWarningTriangleOutlineRegular),
    holdMs: 8000,
    actions: [{
      label: resolveText(retryText),
      onClick: () => {
        if (retryRequested.current) return
        retryRequested.current = true
        setAttempt(attempt + 1)
      },
    }],
    onDone: () => { setFailedAttempt(undefined) },
  })
}

export function registerSessionRecovery(ctx: Context): void {
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'account-session-recovery',
    inject: () => ({ resolveText: ctx.locale.resolveText.bind(ctx.locale) }),
  }, SessionRecoveryOverlay))
}
