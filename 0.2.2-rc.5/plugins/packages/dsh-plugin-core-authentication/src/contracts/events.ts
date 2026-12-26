import type { AuthIdentity, AuthUser, UserIdentityService, PersonalSystemStatus, AuthAccountChange, AccountLifecycle } from './identity.js'
import type { AccountSlotsV1 } from './appearance.js'

export const accountLifecycleKey = 'platform.accountLifecycle'

declare module '@deepseek-ai/cordis' {
  interface Context { userAuth: UserIdentityService; [accountLifecycleKey]: AccountLifecycle }
  interface Events {
    /**
     * Provide the account title and icons.
     * @param collect - Supply one static, public declaration synchronously.
     * @mode emit
     */
    'user-auth/brand'(collect: (slot: AccountSlotsV1['brand']) => void): void
    /**
     * Provide the page background.
     * @param collect - Supply one static, public declaration synchronously.
     * @mode emit
     */
    'user-auth/background'(collect: (slot: AccountSlotsV1['background']) => void): void
    /**
     * Provide account color tokens.
     * @param collect - Supply one static, public declaration synchronously.
     * @mode emit
     */
    'user-auth/palette'(collect: (slot: AccountSlotsV1['palette']) => void): void
    /**
     * Provide disabled provider labels and icons.
     * @param collect - Supply one static, public declaration synchronously.
     * @mode emit
     */
    'user-auth/providers'(collect: (slot: AccountSlotsV1['providers']) => void): void
    /**
     * Provide the image in the existing illustration panel.
     * @param collect - Supply one static, public declaration synchronously.
     * @mode emit
     */
    'user-auth/visual'(collect: (slot: AccountSlotsV1['visual']) => void): void
    /**
     * Resolve the personal system after durable login identity is established.
     * @param identity - Verified public account and its active login session.
     * @param next - Previous provider or the explicitly bound local Host.
     * @mode waterfall
     */
    'user-auth/system-status'(identity: AuthIdentity, next: () => Promise<PersonalSystemStatus>): Promise<PersonalSystemStatus>
    /**
     * Start allocation after a durable account registration.
     * @param user - Newly committed public account.
     * @mode parallel
     */
    'user-auth/registered'(user: AuthUser): void | Promise<void>
    /**
     * End every proxy connection admitted for the revoked login session.
     * @param sessionId - Public login session identifier.
     * @mode emit
     */
    'user-auth/session-revoked'(sessionId: string): void
    /** Account authority changed after its durable commit and session revocation. @mode parallel */
    'user-auth/account-changed'(change: AuthAccountChange): void | Promise<void>
    /** Refresh the committed lifecycle snapshot. The event itself grants no authority. @mode emit */
    'platform/account-lifecycle-changed'(): void
    'user-auth/registration-pending'(): void
  }
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface PrincipalMap {
    readonly dshAccount: { readonly kind: 'dshAccount'; readonly accountId: string; readonly sessionId: string }
  }
}
