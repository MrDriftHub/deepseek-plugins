export interface AccountProfile { username: string; displayName: string; role: 'admin' | 'member'; passwordManagedByDeployment?: true }

function readProfile(value: unknown): AccountProfile | undefined {
  if (!value || typeof value !== 'object' || !('username' in value) || !('displayName' in value) || !('role' in value)) return undefined
  const { username, displayName, role } = value
  if (typeof username !== 'string' || !username.trim() || typeof displayName !== 'string' || !displayName.trim() || (role !== 'admin' && role !== 'member')) return undefined
  return { username, displayName, role,
    ...('passwordManagedByDeployment' in value && value.passwordManagedByDeployment === true ? { passwordManagedByDeployment: true } : {}) }
}

export function createAccountProfile() {
  let profile: AccountProfile | undefined
  let request: AbortController | undefined
  let disposed = false
  const listeners = new Set<() => void>()
  const publish = (next?: AccountProfile): void => {
    if (profile?.username === next?.username && profile?.displayName === next?.displayName && profile?.role === next?.role
      && profile?.passwordManagedByDeployment === next?.passwordManagedByDeployment) return
    profile = next
    for (const listener of listeners) listener()
  }
  const refresh = async (): Promise<void> => {
    if (disposed) return
    request?.abort()
    const pending = request = new AbortController()
    try {
      const response = await fetch('/auth/profile/v1/me', { credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: pending.signal })
      const identity = response.ok ? await response.json() : undefined
      if (pending.signal.aborted || disposed) return
      publish(readProfile(identity))
    } catch {
      if (!pending.signal.aborted && !disposed) publish()
    }
  }
  return {
    source: {
      getSnapshot: () => profile,
      subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    },
    refresh,
    invalidate() { publish(); void refresh() },
    dispose() { disposed = true; request?.abort(); listeners.clear() },
  }
}

export type AccountSource = ReturnType<typeof createAccountProfile>['source']
