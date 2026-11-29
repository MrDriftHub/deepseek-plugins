/**
 * Capability snapshot for the enhancer's browser half.
 *
 * The enterprise browser consumes the public `authorizationState` client service.
 * The central server authenticates every request, including the original
 * single-user profile where there is no enterprise authorization state.
 *
 * Rules from the contract:
 * - unknown (not ready, 401/403/503, stale revision) hides the management entry
 *   and refuses the feature, and never falls back to personal-edition rules
 *   when an authorization service exists;
 * - management (`feature.settings`) is an administrator capability;
 * - an approved, enabled member keeps the composer gesture on sessions the Host
 *   accepts; the Host re-checks every request.
 *
 * No login state is written to localStorage.
 * @module prompt-enhancer/client/permission
 */
import { useEffect, useState } from 'react'
import type { Context } from '../types'

/** One account's relation to the enhancer. */
export type PermissionState = 'personal' | 'member' | 'admin' | 'unknown' | 'denied'

/** The two capabilities the seats care about. */
export interface PermissionSnapshot {
  readonly state: PermissionState
  /** The account may run suggestions/rewrites on sessions it can access. */
  readonly use: boolean
  /** The account may edit the deployment-wide instructions and auxiliary model. */
  readonly manage: boolean
}

/** The part of `authorizationState` this plugin reads. */
interface AuthorizationSnapshot {
  readonly ready: boolean
  readonly revision?: number
  readonly state?: {
    readonly role?: 'admin' | 'member'
    readonly approval?: 'pending' | 'approved' | 'rejected'
    readonly enabled?: boolean
    readonly version?: number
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

/** Single-user native profile; the central server checks the owner credential. */
const NATIVE_OWNER: PermissionSnapshot = { state: 'personal', use: true, manage: true }

const MANAGE_CAPABILITY = 'platform.settings.write'

/**
 * Map a platform snapshot onto the enhancer's two capabilities.
 * @param snapshot - the `authorizationState` value, or undefined while unknown.
 * @returns the derived permission; unknown never grants either capability.
 */
export function permissionOf(snapshot: AuthorizationSnapshot | undefined): PermissionSnapshot {
  if (snapshot === undefined || snapshot.ready !== true || snapshot.state === undefined) {
    return { state: 'unknown', use: false, manage: false }
  }
  const { role, approval, enabled, capabilities } = snapshot.state
  if (approval !== 'approved' || enabled !== true) return { state: 'denied', use: false, manage: false }
  const manage = role === 'admin' && (capabilities ?? snapshot.grants ?? []).includes(MANAGE_CAPABILITY)
  const use = (capabilities ?? snapshot.grants ?? []).includes('system.self.access')
  return { state: role === 'admin' ? 'admin' : 'member', use, manage }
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
  const get = (): PermissionSnapshot => service === undefined ? NATIVE_OWNER : permissionOf(service.getSnapshot())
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
  }, 'prompt-enhancer: authorization changes')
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
export function usePermissionValue(handle: PermissionHandle | undefined, key: 'use' | 'manage'): boolean {
  const [value, setValue] = useState(() => handle?.get()[key] ?? true)
  useEffect(() => {
    if (handle === undefined) return
    const update = (): void => setValue(handle.get()[key])
    update()
    return handle.subscribe(update)
  }, [handle, key])
  return value
}
