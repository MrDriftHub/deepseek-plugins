import { addAbortListener } from 'node:events'
import { AuthError } from '../../contracts/identity.js'

/** A trusted provider verifies an external credential and resolves its existing local binding. */
export interface AuthenticationProvider {
  readonly id: string
  verify(input: {
    readonly credential: string
    readonly origin: string
    readonly signal: AbortSignal
  }): Promise<{ readonly accountId: string } | undefined>
}

export interface AuthenticationProviders {
  register(provider: AuthenticationProvider): () => void
}

export const providerKey = 'authentication.providers'

declare module '@deepseek-ai/cordis' {
  interface Context { [providerKey]: AuthenticationProviders }
}

/** Keep login and session issuance private. The service only exposes registration. */
export function createProviders() {
  let closed = false
  const entries = new Map<string, { verify: AuthenticationProvider['verify']; lifetime: AbortController }>()
  const registry: AuthenticationProviders = Object.freeze({
    register(provider: AuthenticationProvider) {
      if (closed) throw new Error('Authentication unavailable')
      const id = provider?.id
      if (typeof id !== 'string' || !/^[a-z][a-z0-9-]{0,62}$/.test(id)
        || id === 'password' || typeof provider.verify !== 'function') throw new Error('Invalid authentication provider')
      if (entries.has(id)) throw new Error('Authentication provider already registered')
      const entry = { verify: provider.verify.bind(provider), lifetime: new AbortController() }
      entries.set(id, entry)
      return () => {
        if (entries.get(id) !== entry) return
        entries.delete(id)
        entry.lifetime.abort()
      }
    },
  })

  async function verify(id: string, credential: string, origin: string, disconnected: AbortSignal) {
    const entry = entries.get(id)
    if (!entry || !credential.trim()) throw new AuthError('INVALID_CREDENTIALS', 401)
    const signal = AbortSignal.any([disconnected, entry.lifetime.signal])
    let accountId: string | undefined
    try {
      signal.throwIfAborted()
      // Bound the request even if a provider fails to honor cancellation.
      let cancel!: () => void
      const cancelled = new Promise<never>((_, reject) => { cancel = () => reject(signal.reason) })
      using listener = addAbortListener(signal, cancel)
      const binding = await Promise.race([entry.verify({ credential, origin, signal }), cancelled])
      accountId = binding?.accountId
    } catch {
      // Provider responses, tokens and exceptions must not be exposed to the client or logs.
      throw new AuthError('AUTH_UNAVAILABLE', 503)
    }
    if (typeof accountId !== 'string') throw new AuthError('INVALID_CREDENTIALS', 401)
    return { accountId, signal }
  }

  function close(): void {
    closed = true
    for (const entry of entries.values()) entry.lifetime.abort()
    entries.clear()
  }
  return { registry, verify, close }
}
