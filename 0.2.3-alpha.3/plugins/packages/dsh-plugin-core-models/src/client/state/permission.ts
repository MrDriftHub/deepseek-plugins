/** The Models page consumes the current session's public in-memory authority. */
import type { Context } from '@deepseek-ai/cordis'

export const AUTHORIZATION_SERVICE = 'authorizationState'
export const ADMIN_CAPABILITY = 'platform.settings.write'
export const READ_CAPABILITY = 'platform.settings.read'

export type PermissionState = 'unknown' | 'member' | 'admin' | 'denied'
interface AuthorizationSnapshot {
  readonly ready: boolean
  readonly scope: string
  readonly revision: number
  readonly state?: {
    readonly role: string
    readonly approval: string
    readonly enabled: boolean
    readonly capabilities: readonly string[]
  }
}
export interface AuthorizationSource {
  getSnapshot(): AuthorizationSnapshot | undefined
  subscribe(listener: () => void): () => void
}

interface PermissionView {
  readonly state: PermissionState
  readonly revision: number
  readonly capabilities: readonly string[]
}

export function permissionState(snapshot: AuthorizationSnapshot | undefined): PermissionState {
  if (snapshot?.ready !== true || snapshot.scope !== 'session') return 'unknown'
  const state = snapshot.state
  if (state?.approval !== 'approved' || state.enabled !== true || !Array.isArray(state.capabilities)) return 'denied'
  return state.role === 'admin' && state.capabilities.includes(ADMIN_CAPABILITY) ? 'admin' : 'member'
}

export function canManageGlobalModels(view: PermissionView): boolean {
  return canSelectSessionModel(view) && view.capabilities.includes('system.self.access')
}

export function canRevealSavedKey(view: PermissionView): boolean {
  return view.state === 'admin' && view.capabilities.includes(READ_CAPABILITY) && view.capabilities.includes(ADMIN_CAPABILITY)
}

export function canSelectSessionModel(view: PermissionView): boolean {
  return view.state === 'member' || view.state === 'admin'
}

function viewOf(snapshot: AuthorizationSnapshot | undefined): PermissionView {
  const state = permissionState(snapshot)
  const capabilities = state === 'member' || state === 'admin' ? snapshot?.state?.capabilities ?? [] : []
  return Object.freeze({
    state,
    revision: typeof snapshot?.revision === 'number' ? snapshot.revision : -1,
    capabilities: Object.freeze([...capabilities]),
  })
}

export function createPermissionStore(ctx?: Pick<Context, 'get'>) {
  const candidate = ctx?.get(AUTHORIZATION_SERVICE) as AuthorizationSource | undefined
  const source = typeof candidate?.getSnapshot === 'function' && typeof candidate.subscribe === 'function' ? candidate : undefined
  let view = viewOf(source?.getSnapshot())
  let disposed = false
  const listeners = new Set<() => void>()
  const refresh = (): void => {
    if (disposed) return
    const snapshot = source?.getSnapshot()
    const next = viewOf(snapshot)
    // A disconnect or new session can reset the revision; the Host owns that transition.
    if (next.state !== 'unknown' && next.revision < view.revision) return
    if (view.state === next.state && view.revision === next.revision
      && view.capabilities.length === next.capabilities.length
      && view.capabilities.every((capability, index) => capability === next.capabilities[index])) return
    view = next
    for (const listener of listeners) listener()
  }
  const stop = source?.subscribe(refresh)
  refresh()
  return {
    getSnapshot: () => view,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    refresh,
    dispose() {
      if (disposed) return
      disposed = true
      stop?.()
      listeners.clear()
    },
  }
}
