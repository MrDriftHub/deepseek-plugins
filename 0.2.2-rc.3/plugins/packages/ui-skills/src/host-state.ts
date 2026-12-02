/**
 * Minimal local projection of the host authorization contract.
 *
 * The marketplace never imports the authentication publisher's package, source
 * or types. It reads the frozen, versioned cross-plugin names below through the
 * public Cordis surface only: `ctx.get('service')` for trusted state and
 * `ctx.on('<versioned-event>')` for invalidation. Everything this package
 * consumes is declared here so a contract change is a single local edit.
 *
 * Contract version: 1 (2026-11-18 platform state interface).
 */
import type { Context } from '@deepseek-ai/cordis'
import { MarketError, object } from './contract.js'

/** Host authorization service, read by name (never imported). */
export const HOST_AUTH_SERVICE = 'userAuth'
/** Versioned event: `{ userId, authorizationVersion, reason, actorId? }`. */
export const ACCOUNT_CHANGED_EVENT = 'user-auth/account-changed'
/** Versioned event: a login session was revoked; it can no longer authorize writes. */
export const SESSION_REVOKED_EVENT = 'user-auth/session-revoked'

/** Every approved account; the base capability for authenticated calls. */
export const CAPABILITY_ACCESS = 'system.self.access'
/** Marketplace capability: browse, preview, install and publish skills. */
export const CAPABILITY_BROWSE = 'feature.skills'

/** Only these fields of the published authorization state are consumed. */
export interface HostAuthorization {
  readonly role: 'admin' | 'member'
  readonly approval: 'pending' | 'approved' | 'rejected'
  readonly enabled: boolean
  /** Durable authorization version; it changes whenever account authority changes. */
  readonly version: number
  readonly capabilities: readonly string[]
}

export interface HostAccount {
  readonly user: { readonly id: string }
  readonly authorization: HostAuthorization
}

/** The trusted account authorization service. */
export interface HostAuthorizationService {
  authorizeUser(userId: string, capability: string): HostAccount | undefined
}

/** The complete state this package consumes at one point in time. */
export interface HostAccess {
  readonly accountId: string
  readonly authorizationVersion: number
  readonly canBrowse: boolean
  readonly canInstall: boolean
  readonly canPublish: boolean
}

export interface HostState {
  /**
   * Resolve current authority for one account.
   * @returns undefined when the state is unapproved, disabled or expired.
   */
  access(accountId: string): Promise<HostAccess | undefined>
  /** Monotonic per-account invalidation counter, bumped by contract events. */
  revision(accountId: string): number
}

function stateUnavailable(): never {
  // The host has not provided the contract at all (not loaded, or not ready).
  throw new MarketError('STATE_UNAVAILABLE', 503)
}

/**
 * Read authorization only from the trusted host service; never from client input.
 * @param ctx - owning Cordis context.
 * @returns the local host-state reader.
 */
export function createHostState(ctx: Context, ready: (accountId: string) => boolean): HostState {
  const auth = (): HostAuthorizationService | undefined => {
    try { return ctx.get(HOST_AUTH_SERVICE) as HostAuthorizationService | undefined }
    catch { return undefined }
  }
  const revisions = new Map<string, number>()
  const revision = (accountId: string): number => revisions.get(accountId) ?? 0

  ctx.effect(() => {
    const events = ctx as unknown as {
      on(event: string, listener: (payload: unknown) => void): () => void
    }
    return events.on(ACCOUNT_CHANGED_EVENT, change => {
      if (object(change) && typeof change.userId === 'string') revisions.set(change.userId, revision(change.userId) + 1)
    })
  }, 'skill-marketplace: host authorization events')

  return {
    async access(accountId) {
      const service = auth()
      if (!service) stateUnavailable()
      let account: HostAccount | undefined
      try { account = service.authorizeUser(accountId, CAPABILITY_ACCESS) }
      catch { stateUnavailable() }
      if (!account) return undefined
      const { approval, enabled, version, capabilities } = account.authorization
      if (approval !== 'approved' || !enabled) return undefined
      const granted = new Set(capabilities)
      if (!granted.has(CAPABILITY_ACCESS)) return undefined
      const canBrowse = granted.has(CAPABILITY_BROWSE)
      return {
        accountId,
        authorizationVersion: version,
        canBrowse,
        canInstall: canBrowse && ready(accountId),
        canPublish: canBrowse,
      }
    },
    revision,
  }
}

/**
 * Re-read authority before a durable write or commit.
 * @param host - current state reader.
 * @param snapshot - authority captured when the request was accepted.
 * @param revision - invalidation counter captured with the snapshot.
 * @throws MarketError AUTHORIZATION_REVOKED when authority or its version changed.
 */
export async function assertAuthority(host: HostState, snapshot: HostAccess, revision: number): Promise<void> {
  const current = await host.access(snapshot.accountId)
  if (!current || current.authorizationVersion !== snapshot.authorizationVersion || host.revision(snapshot.accountId) !== revision) {
    throw new MarketError('AUTHORIZATION_REVOKED', 403)
  }
}
