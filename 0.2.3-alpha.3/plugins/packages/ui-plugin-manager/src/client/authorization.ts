import type { Context } from '@deepseek-ai/cordis'

export const AUTHORIZATION_SERVICE = 'authorizationState'

interface SessionAuthorization {
  readonly ready?: boolean
  readonly scope?: string
  readonly state?: {
    readonly role?: string
    readonly approval?: string
    readonly enabled?: boolean
    readonly capabilities?: readonly string[]
  }
}

interface AuthorizationState {
  getSnapshot(): SessionAuthorization | undefined
  subscribe(listener: () => void): () => void
  refresh?(): Promise<void>
}

export function canManagePlugins(snapshot: SessionAuthorization | undefined): boolean {
  const state = snapshot?.state
  return snapshot?.ready === true && snapshot.scope === 'session'
    && state?.role === 'admin' && state.approval === 'approved' && state.enabled === true
    && Array.isArray(state.capabilities) && state.capabilities.includes('platform.settings.read')
}

export function observePluginAccess(ctx: Context, mount: (denied: () => void) => () => void): () => void {
  const state = ctx.get(AUTHORIZATION_SERVICE) as AuthorizationState | undefined
  if (typeof state?.getSnapshot !== 'function' || typeof state.subscribe !== 'function') return () => {}
  let release: (() => void) | undefined
  let deniedSnapshot: SessionAuthorization | undefined
  const sync = (): void => {
    const snapshot = state.getSnapshot()
    if (snapshot === deniedSnapshot || !canManagePlugins(snapshot)) {
      release?.()
      release = undefined
      return
    }
    release ??= mount(() => {
      deniedSnapshot = state.getSnapshot()
      sync()
      void state.refresh?.()
    })
  }
  const stop = state.subscribe(sync)
  sync()
  return () => { stop(); release?.() }
}
