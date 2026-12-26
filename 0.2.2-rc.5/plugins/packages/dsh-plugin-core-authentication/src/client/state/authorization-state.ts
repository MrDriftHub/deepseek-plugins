/**
 * Current-session authorization snapshot shared with other Client plugins.
 *
 * This in-memory snapshot holds the account's platform capabilities for one
 * connection. Business permissions are published separately by access.state.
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
  readonly accountId: string
  readonly username: string
  readonly displayName: string
  readonly administrator: boolean
  readonly deploymentAdministrator: boolean
}

export interface AuthorizationStateService {
  getSnapshot(): AuthorizationSnapshot | undefined
  subscribe(listener: () => void): () => void
  refresh(): Promise<void>
}

declare module '@deepseek-ai/cordis' {
  interface Context { authorizationState: AuthorizationStateService }
}

interface StateResponse { readonly state?: unknown; readonly account?: unknown; readonly deploymentAdministrator?: unknown }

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
  return Object.freeze({ role, approval, enabled, version, capabilities: Object.freeze([...capabilities]) })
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
        && snapshot.ready === next.ready && snapshot.accountId === next.accountId
        && snapshot.username === next.username && snapshot.displayName === next.displayName
        && snapshot.state.role === next.state.role && snapshot.state.approval === next.state.approval
        && snapshot.state.enabled === next.state.enabled
        && snapshot.state.capabilities.length === next.state.capabilities.length
        && snapshot.state.capabilities.every((capability, index) => capability === next.state.capabilities[index])
        && snapshot.administrator === next.administrator
        && snapshot.deploymentAdministrator === next.deploymentAdministrator) return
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
      const account = stateBody?.account
      if (!record(account) || typeof account.id !== 'string' || typeof account.username !== 'string'
        || typeof account.displayName !== 'string') { publish(); return }
      publish(Object.freeze({
        ready: true, scope: 'session', revision: state.version, state,
        accountId: account.id, username: account.username, displayName: account.displayName,
        administrator: state.role === 'admin', deploymentAdministrator: stateBody?.deploymentAdministrator === true,
      }))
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
