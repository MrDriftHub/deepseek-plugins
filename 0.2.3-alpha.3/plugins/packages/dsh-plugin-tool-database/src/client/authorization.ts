import { permission } from '../shared/permissions.js'
import { onManagementDenied } from './api.js'

export interface AccessState {
  can(key: string): boolean
  subscribe(listener: () => void): () => void
}

/** A lost page permission removes both the launcher and an open panel. */
export function observeAccess(access: AccessState, mount: () => () => void): () => void {
  let release: (() => void) | undefined
  const close = () => {
    release?.()
    release = undefined
  }
  const sync = () => {
    if (access.can(permission.connections)) release ??= mount()
    else close()
  }
  const unsubscribe = access.subscribe(sync)
  const stopDenial = onManagementDenied(close)
  sync()
  return () => { unsubscribe(); stopDenial(); close() }
}
