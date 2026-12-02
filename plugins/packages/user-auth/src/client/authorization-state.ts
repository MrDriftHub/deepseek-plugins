/**
 * Current-session authorization snapshot shared with other Client plugins.
 *
 * The server derives capabilities from the account role and status; this module
 * only mirrors the two public endpoints into memory for the current connection.
 * It never persists values and never authorizes a server operation by itself.
 */
import type { Context } from '@deepseek-ai/cordis'

export interface AuthorizationStateValue {
  readonly role: 'admin' | 'member'
  readonly approval: 'pending' | 'approved' | 'rejected'
  readonly enabled: boolean
  readonly version: number
  readonly capabilities: readonly string[]
}

export interface AuthorizationSnapshot {
  readonly ready: boolean
  readonly scope: 'session'
  readonly revision: number
  readonly state: AuthorizationStateValue
  readonly grants: readonly string[]
  readonly administrator: boolean
}

export interface AuthorizationStateService {
  getSnapshot(): AuthorizationSnapshot | undefined
  subscribe(listener: () => void): () => void
  refresh(): Promise<void>
}

declare module '@deepseek-ai/cordis' {
  interface Context { authorizationState: AuthorizationStateService }
}

interface StateResponse { readonly state?: unknown; readonly grants?: unknown }
interface FeaturesResponse {
  readonly access?: { readonly grants?: unknown; readonly administrator?: unknown; readonly state?: unknown }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stateOf(value: unknown): AuthorizationStateValue | undefined {
  if (!record(value)) return
  const { role, approval, enabled, version, capabilities } = value
  if ((role !== 'admin' && role !== 'member')
    || (approval !== 'pending' && approval !== 'approved' && approval !== 'rejected')
    || typeof enabled !== 'boolean' || typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1
    || !Array.isArray(capabilities) || !capabilities.every(capability => typeof capability === 'string')) return
  return { role, approval, enabled, version, capabilities }
}

function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || !value.every(item => typeof item === 'string')) return
  return [...value]
}

/**
 * Build the per-connection snapshot reader.
 * @param getContext - owning Client context, resolved lazily.
 * @returns the shared service.
 */
export function createAuthorizationState(getContext: () => Context): AuthorizationStateService {
  let snapshot: AuthorizationSnapshot | undefined
  let request: AbortController | undefined
  let disposed = false
  const listeners = new Set<() => void>()
  const publish = (next?: AuthorizationSnapshot): void => {
    if (next === undefined ? snapshot === undefined
      : snapshot !== undefined && snapshot.revision === next.revision
        && snapshot.ready === next.ready && snapshot.grants.length === next.grants.length
        && snapshot.state.role === next.state.role && snapshot.state.approval === next.state.approval
        && snapshot.state.enabled === next.state.enabled
        && snapshot.grants.every((grant, index) => grant === next.grants[index])
        && snapshot.state.capabilities.length === next.state.capabilities.length
        && snapshot.state.capabilities.every((capability, index) => capability === next.state.capabilities[index])
        && snapshot.administrator === next.administrator) return
    snapshot = next
    for (const listener of listeners) listener()
  }
  const read = async (path: string, pending: AbortController): Promise<unknown> => {
    const response = await fetch(path, {
      credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: pending.signal,
    })
    if (!response.ok) return undefined
    return response.json()
  }
  const refresh = async (): Promise<void> => {
    if (disposed) return
    request?.abort()
    const pending = request = new AbortController()
    try {
      const stateBody = await read('/auth/state/v1/me', pending) as StateResponse | undefined
      if (pending.signal.aborted || disposed) return
      const state = stateOf(stateBody?.state)
      if (state === undefined) { publish(); return }
      let grants = stringList(stateBody?.grants)
      if (grants === undefined) {
        const featuresBody = await read('/auth/features/v1/me', pending).catch(() => undefined)
        if (pending.signal.aborted || disposed) return
        const access = record(featuresBody) ? (featuresBody as FeaturesResponse).access : undefined
        grants = stringList(record(access) ? access.grants : undefined)
      }
      publish({ ready: true, scope: 'session', revision: state.version, state, grants: grants ?? [], administrator: state.role === 'admin' })
    } catch {
      if (!pending.signal.aborted && !disposed) publish()
    }
  }
  const context = getContext()
  const events = context as unknown as { on(event: string, listener: () => void): () => void }
  const reset = (): void => { publish(); void refresh() }
  context.effect(() => {
    const disconnect = events.on('connection/reset', reset)
    window.addEventListener('dsh:identity-changed', reset)
    void refresh()
    return () => {
      disposed = true
      request?.abort()
      disconnect()
      window.removeEventListener('dsh:identity-changed', reset)
      listeners.clear()
    }
  }, 'user-auth: authorization state lifecycle')
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
    refresh,
  }
}
