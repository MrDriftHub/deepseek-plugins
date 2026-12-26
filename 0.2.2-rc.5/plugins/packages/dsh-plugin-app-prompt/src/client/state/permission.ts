// access.state controls the mounted slots. Recheck account status and platform capabilities on updates.
import { useEffect, useState } from 'react'
import type { Context } from '../../contracts/runtime'

/** One account's relation to the enhancer. */
export type PermissionState = 'personal' | 'member' | 'admin' | 'unknown' | 'denied'

/** Account status shared by the composer and page. */
export interface PermissionSnapshot {
  readonly state: PermissionState
  /** The account may run suggestions/rewrites on sessions it can access. */
  readonly use: boolean
}

/** The part of `authorizationState` this plugin reads. */
interface AuthorizationSnapshot {
  readonly ready: boolean
  readonly state?: {
    readonly role?: 'admin' | 'member'
    readonly approval?: 'pending' | 'approved' | 'rejected'
    readonly enabled?: boolean
    readonly capabilities?: readonly string[]
  }
  readonly grants?: readonly string[]
  readonly administrator?: boolean
}

/** The Client service shape from the handoff contract. */
interface AuthorizationStateService {
  getSnapshot(): AuthorizationSnapshot | undefined
  subscribe?(listener: () => void): () => void
  refresh?(): Promise<void>
}

/**
 * Read personal account access. Page grants are checked by the navigation slot.
 * @param snapshot - the `authorizationState` value, or undefined while unknown.
 * @returns the derived permission; unknown never grants either capability.
 */
export function permissionOf(snapshot: AuthorizationSnapshot | undefined): PermissionSnapshot {
  if (snapshot === undefined || snapshot.ready !== true || snapshot.state === undefined) {
    return { state: 'unknown', use: false }
  }
  const { role, approval, enabled, capabilities } = snapshot.state
  if (approval !== 'approved' || enabled !== true) return { state: 'denied', use: false }
  const use = (capabilities ?? snapshot.grants ?? []).includes('system.self.access')
  return { state: role === 'admin' ? 'admin' : 'member', use }
}

/** A live view of the permission; components subscribe so revocation re-renders. */
export interface PermissionHandle {
  get(): PermissionSnapshot
  subscribe(listener: () => void): () => void
  /** Force a fresh read where the service supports it. */
  refresh(): void
}

/**
 * Build the live permission handle over the Client authorization service.
 * @param ctx - the browser plugin context.
 * @returns a handle that follows revisions and refresh on focus.
 */
export function permissionHandle(ctx: Context): PermissionHandle {
  const service = ctx.get('authorizationState') as AuthorizationStateService | undefined
  const listeners = new Set<() => void>()
  const notify = (): void => { for (const listener of listeners) listener() }
  const get = (): PermissionSnapshot => permissionOf(service?.getSnapshot())
  const onFocus = (): void => {
    void service?.refresh?.()
    notify()
  }
  ctx.effect(() => {
    const unsubscribe = service?.subscribe?.(notify)
    window.addEventListener('focus', onFocus)
    return () => {
      unsubscribe?.()
      window.removeEventListener('focus', onFocus)
      listeners.clear()
    }
  }, 'app-prompt: authorization changes')
  return {
    get,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    refresh: () => { void service?.refresh?.(); notify() },
  }
}

/**
 * Follow one capability of a live permission handle.
 * @param handle - the handle handed through the slot's inject seat.
 * @param key - which capability the component renders against.
 * @returns the current value; revocation re-renders the component.
 */
export function usePermissionValue(handle: PermissionHandle | undefined, key: 'use'): boolean {
  const [value, setValue] = useState(() => handle?.get()[key] ?? true)
  useEffect(() => {
    if (handle === undefined) return
    const update = (): void => setValue(handle.get()[key])
    update()
    return handle.subscribe(update)
  }, [handle, key])
  return value
}
