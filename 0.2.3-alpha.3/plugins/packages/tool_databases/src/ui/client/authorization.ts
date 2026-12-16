import type { Context } from '@deepseek-ai/cordis'
import { onManagementDenied } from './api.js'

interface AuthorizationSnapshot {
  readonly ready: boolean
  readonly scope: string
  readonly state: {
    readonly role: string
    readonly approval: string
    readonly enabled: boolean
    readonly capabilities: readonly string[]
  }
}

export interface AuthorizationState {
  getSnapshot(): AuthorizationSnapshot | undefined
  subscribe(listener: () => void): () => void
  refresh(): Promise<void>
}

export function observeAdministrator(ctx: Context, mount: () => () => void): () => void {
  const authorization = ctx.get('authorizationState') as AuthorizationState
  let release: (() => void) | undefined
  let deniedSnapshot: AuthorizationSnapshot | undefined
  const sync = () => {
    const snapshot = authorization.getSnapshot()
    const state = snapshot?.state
    if (snapshot === deniedSnapshot || snapshot?.ready !== true || snapshot.scope !== 'session'
      || state?.role !== 'admin' || state.approval !== 'approved' || !state.enabled
      || !state.capabilities.includes('platform.settings.read')) {
      release?.()
      release = undefined
      return
    }
    release ??= mount()
  }
  const unsubscribe = authorization.subscribe(sync)
  const stopDenial = onManagementDenied(() => {
    deniedSnapshot = authorization.getSnapshot()
    sync()
    void authorization.refresh()
  })
  sync()
  return () => { unsubscribe(); stopDenial(); release?.() }
}
