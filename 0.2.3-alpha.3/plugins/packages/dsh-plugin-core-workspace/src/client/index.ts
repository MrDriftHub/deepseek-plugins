import { createElement, useSyncExternalStore } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-client-connection/client'
import type {} from '@deepseek-ai/dsh-api-gateway/client'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots'
import { approvalFeed, approvalFeedEndpoint, type ApprovalSnapshot, type ApprovalView } from '../approvals/approval-feed.js'
import { registerSessionRecovery } from './session-recovery.js'
import { registerPreviewDownload } from './PreviewDownload.js'
import { Toast, IconWarningOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'

type Decision = 'allowed-once' | 'rejected'
interface AccountApproval {
  key: string
  kind: 'account-approval'
  sessionId: SessionId
  view: ApprovalView
  answer(decision: Decision): Promise<void>
  answerable(): boolean
}
interface ApprovalCardInput {
  requestKey: string
  title: string
  callId?: string
  canAnswer(): boolean
  onAllow(): Promise<void>
  onReject(): Promise<void>
}
declare module '@deepseek-ai/dsh-client-ui-session/client' {
  interface SessionPendingInteractionMap { 'account-approval': AccountApproval }
}

async function request<T>(operation: 'watch' | 'answer', args: object, signal: AbortSignal): Promise<T | undefined> {
  const response = await fetch(`/session-approvals/v1/${operation}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin', cache: 'no-store', signal,
    body: JSON.stringify(args),
  })
  if (response.status === 404 || response.status === 401 || response.status === 403) return undefined
  if (!response.ok) throw new Error('Approval connection failed')
  const { result } = await response.json() as { result?: { ok: boolean; value?: T } }
  return result?.ok ? result.value : undefined
}

export const inject = ['connection', 'locale', 'slots', 'uiSession', 'remote', 'remoteAccess']

export async function apply(ctx: Context): Promise<void> {
  registerSessionRecovery(ctx)
  ctx.inject(['remote.workspaceFiles', 'fileActions', 'contextMenus', 'remote.session'], registerPreviewDownload)
  await ctx.remote.$mount(approvalFeed)
  ctx.inject(['remote.accountApprovals'], mountApprovals)
}

function mountApprovals(ctx: Context): void {
  const publish = ctx.uiSession.registerPendingInteraction<AccountApproval>(() => 0)
  const pending = new Map<string, () => void>()
  const toastListeners = new Set<() => void>()
  let sequence = 0
  let toast: { id: number; message: string } | undefined
  let connection: AbortController | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  let usingMux = false
  let hasMuxAccess = false
  const muxAvailable = (): boolean => hasMuxAccess
    && (Reflect.get(globalThis, 'DSH_ACCOUNT_EVENTS_V1') as { connected?: boolean } | undefined)?.connected === true

  const setToast = (message: string) => {
    toast = message ? { id: ++sequence, message } : undefined
    for (const listener of toastListeners) listener()
  }
  const release = (id: string) => { pending.get(id)?.(); pending.delete(id) }
  const reset = () => {
    connection?.abort()
    clearTimeout(retry)
    for (const id of pending.keys()) release(id)
  }

  async function* followHttp(signal: AbortSignal): AsyncIterable<ApprovalSnapshot> {
    let revision: string | undefined
    while (!signal.aborted) {
      const state = await request<ApprovalSnapshot>('watch', { revision }, signal)
      if (state === undefined || signal.aborted) return
      revision = state.revision
      yield state
    }
  }

  async function follow(source: AsyncIterable<ApprovalSnapshot>, signal: AbortSignal) {
    for await (const state of source) {
      if (signal.aborted) return
      const next = new Set(state.requests.map(view => view.id))
      for (const id of pending.keys()) if (!next.has(id)) release(id)
      for (const view of state.requests) {
        if (pending.has(view.id)) continue
        pending.set(view.id, publish({
          key: view.id, kind: 'account-approval', sessionId: view.sessionId as SessionId, view,
          async answer(decision) {
            try {
              const result = await request('answer', { id: view.id, sessionId: view.sessionId, decision }, signal)
              if (result === undefined) throw new Error('Approval is unavailable')
              release(view.id)
            } catch (error) {
              if (!signal.aborted) {
                setToast(ctx.locale.resolveText({ en: 'Approval could not be submitted.', zh: '审批提交失败。' }))
              }
              throw error
            }
          },
          answerable: () => !signal.aborted && pending.has(view.id),
        }, async () => { release(view.id) }))
      }
    }
  }

  const start = () => {
    reset()
    const active = connection = new AbortController()
    usingMux = muxAvailable()
    const source = usingMux ? ctx.remote.accountApprovals.watch(active.signal) : followHttp(active.signal)
    void follow(source, active.signal).then(() => {
      if (!active.signal.aborted) reset()
    }, () => {
      if (active.signal.aborted) return
      reset()
      retry = setTimeout(start, 2000)
    })
  }

  ctx.slots.inject('conversation.composer', () => ctx.slots.register({
    name: 'conversation.composer', priority: 1,
    select: ({ pendingInteraction }) => pendingInteraction?.kind === 'account-approval' ? pendingInteraction : null,
  }, ({ matched, renderFactorySlot }: { matched: AccountApproval } & PropsRenderFactories) => {
    // The stock approval package owns the visual and keyboard interaction of this public factory.
    const render = renderFactorySlot as unknown as (slot: 'conversation.approval.card', props: ApprovalCardInput) => ReturnType<typeof createElement>
    const view = matched.view
    return render('conversation.approval.card', {
      requestKey: matched.key,
      title: view.displayReason === undefined ? view.reason ?? view.toolName : ctx.locale.resolveText(view.displayReason),
      callId: view.callId, canAnswer: matched.answerable,
      onAllow: () => matched.answer('allowed-once'), onReject: () => matched.answer('rejected'),
    })
  }))

  ctx.slots.inject('shell.overlay', () => ctx.slots.register({ name: 'shell.overlay', id: 'account-approval-toast' }, () => {
    const notice = useSyncExternalStore(listener => {
      toastListeners.add(listener)
      return () => { toastListeners.delete(listener) }
    }, () => toast)
    if (!notice) return null
    return createElement(Toast, {
      key: notice.id, text: notice.message, icon: createElement(IconWarningOutlineRegular),
      holdMs: 3200, onDone: () => setToast(''),
    })
  }))

  ctx.effect(() => {
    let listening = false
    const reconnect = ctx.on('connection/reset', start)
    const transportChanged = () => { if (listening && muxAvailable() !== usingMux) start() }
    const accessChanged = ctx.remoteAccess.whenAccess(approvalFeedEndpoint, () => {
      hasMuxAccess = true
      transportChanged()
      return () => { hasMuxAccess = false; transportChanged() }
    })
    window.addEventListener('dsh:identity-changed', start)
    window.addEventListener('dsh:account-transport-changed', transportChanged)
    listening = true
    start()
    return () => {
      listening = false
      reconnect()
      accessChanged()
      window.removeEventListener('dsh:identity-changed', start)
      window.removeEventListener('dsh:account-transport-changed', transportChanged)
      reset()
    }
  }, 'account approvals: current connection')
}
