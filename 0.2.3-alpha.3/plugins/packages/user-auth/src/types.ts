/** Public account data; password material and session tokens are never included. */
export interface AuthUser {
  readonly id: string
  readonly username: string
  readonly displayName: string
  readonly createdAt: number
}

/** Public session data. Its id is unrelated to the opaque browser credential. */
export interface AuthSession {
  readonly id: string
  readonly expiresAt: number
}

export type AuthRole = 'admin' | 'member'
export type AuthApproval = 'pending' | 'approved' | 'rejected'

/** Read-only account state for trusted server-side resource owners. */
export interface AccountLifecycleState {
  readonly kind: 'deployment-administrator' | 'member'
  readonly status: 'active' | 'disabled' | 'deleted'
  readonly revision: number
}

export interface AccountDeletion {
  readonly accountId: string
  readonly revision: number
}

export interface AccountLifecycleV1 {
  readonly version: 1
  state(accountId: string): AccountLifecycleState | undefined
  deletions(): readonly AccountDeletion[]
}

/**
 * The capability vocabulary every plugin authorizes against. Capabilities are derived by
 * the server from account role, state and the managed personal-settings grant; a plugin
 * authorizes operations against these capabilities, not client-supplied preferences.
 *
 * - `system.self.access`: every approved account (personal center, password change, sign out).
 * - `feature.*`: product areas. `skills`, `automation` and `trajectory` are member capabilities; `settings`
 *   may also be granted to a member for personal settings. The rest require an administrator.
 *   Automation and trajectory data remain scoped to the owning account.
 * - `platform.*`: administrator operations on the deployment itself.
 */
export type AuthCapability =
  | 'system.self.access'
  | 'feature.skills'
  | 'feature.automation'
  | 'feature.settings'
  | 'feature.users'
  | 'feature.plugins'
  | 'feature.trajectory'
  | 'feature.agents'
  | 'platform.settings.read' | 'platform.settings.write'
  | 'platform.users.read' | 'platform.users.manage'

/** Stable product area with a separate package owner when the plugin has been renamed. */
export interface AuthFeature {
  readonly id: string
  readonly name: string
  readonly ownerPackage?: string
  readonly tabs: readonly { readonly surface: 'sidebar' | 'settings'; readonly id: string; readonly label: string; readonly labels?: Readonly<Record<string, string>> }[]
  /**
   * Capability that makes this area available. An absent capability keeps the area
   * administrator-only, so a member can never receive it by accident.
   */
  readonly capability?: AuthCapability
  /** Discoverable in administration, but still protected by platform capabilities. */
  readonly administratorOnly?: true
  /** Additional Host package bindings from the trusted deployment, for split Client/Host packages. */
  readonly hostPackages?: readonly string[]
}

/**
 * The published account state. This is the whole authorization standard: plugins read
 * these values and nothing else. The decision never needs a user id.
 */
export interface AuthState {
  readonly role: AuthRole
  readonly approval: AuthApproval
  readonly enabled: boolean
  readonly version: number
  readonly capabilities: readonly AuthCapability[]
}

/** Current server-derived authority; client copies never authorize an operation. */
export interface AuthAuthorization extends AuthState {
  /**
   * Compatibility projection of `capabilities` onto registered product areas. New code must
   * read `capabilities`; this list disappears once every consumer has migrated.
   */
  readonly features?: readonly string[]
}

/** Administration view. Password material and credentials are never returned. */
export interface ManagedAccount extends AuthUser {
  readonly role: AuthRole
  readonly approval: AuthApproval
  readonly enabled: boolean
  readonly version: number
  /** Durable member preference. Administrators have settings access independently of this grant. */
  readonly settingsAccess: boolean
  readonly reviewedAt?: number
  readonly protected?: true
}

export type AuthAccountState = 'all' | 'pending' | 'available' | 'rejected' | 'disabled'
export type AuthAccountAction = 'approve' | 'reject' | 'enable' | 'disable' | 'role' | 'authorize' | 'revoke' | 'modify' | 'delete' | 'reset'
export interface AuthAccountListOptions {
  readonly search?: string
  readonly state?: AuthAccountState
  readonly role?: 'all' | AuthRole
  readonly page?: number
  readonly pageSize?: number
}
export interface AuthAccountList {
  readonly items: readonly ManagedAccount[]
  readonly total: number
  readonly page: number
  readonly pageSize: number
  /** Whole-registry counts, independent of the current search and filters. */
  readonly counts: Readonly<Record<AuthAccountState, number>>
}
export interface AuthAccountChange {
  readonly userId: string
  /** Verified management actor; absent for trusted deployment/bootstrap operations. */
  readonly actorId?: string
  readonly authorizationVersion: number
  readonly reason: AuthAccountAction | 'bootstrap' | 'features'
}

/** Server-proven execution authority of an embedded Desktop browser session. */
export interface DesktopBrowserBinding {
  readonly deviceId: string
  readonly deviceSessionId: string
  readonly expiresAt: number
}

/** Identity established by the server from an active login session. */
export interface AuthIdentity {
  readonly user: AuthUser
  readonly session: AuthSession
  readonly authorization: AuthAuthorization
  readonly desktop?: DesktopBrowserBinding
}

/** Server-owned browser origin and cookie proof for the personal account API. */
export interface AuthProfileBinding {
  readonly origin: string
  readonly cookieName: string
  resolve(): AuthIdentity | undefined
}

/** Identity established by a login provider, usable by independent system and execution plugins. */
export interface UserIdentityService {
  readonly hostUserId: string | undefined
  identityOf(peer: import('@deepseek-ai/dsh-client-connection').PeerScope): AuthIdentity | undefined
  /** Admit a platform browser session as a non-owner Peer in the central official transport. */
  admitNative?(request: import('@deepseek-ai/dsh-client-connection').ConnectionTrustRequest): import('@deepseek-ai/dsh-client-connection').PeerAdmission
  requireUser(): AuthUser
  getUser(userId: string): AuthUser | undefined
  /** Internal deployment check also counts disabled and pending accounts. */
  hasAccount?(userId: string): boolean
  resolveSessionId(sessionId: string): AuthIdentity | undefined
  authorizeSession(sessionId: string, capability: AuthCapability): AuthIdentity | undefined
  /** Trusted provisioner read; this does not authenticate an HTTP caller. */
  authorizeUser(userId: string, capability: AuthCapability): { user: AuthUser; authorization: AuthAuthorization } | undefined
  webOrigin?(request: import('@deepseek-ai/dsh-client-connection').ConnectionTrustRequest): URL | undefined
  resolveRequest(request: import('@deepseek-ai/dsh-client-connection').ConnectionTrustRequest): AuthIdentity | undefined
  /** Handle public account requests for a trusted same-process ingress. */
  handleAuth?(request: import('node:http').IncomingMessage, response: import('node:http').ServerResponse): Promise<boolean>
  /** Server-owned adapters return a proven account/session binding, never caller-supplied roles. */
  registerRequestIdentityResolver(resolver: (request: import('node:http').IncomingMessage) => AuthIdentity | undefined): () => void
  resolveManagementRequest(request: import('node:http').IncomingMessage): AuthIdentity | undefined
  handleManagement(request: import('node:http').IncomingMessage, response: import('node:http').ServerResponse, identity: AuthIdentity): Promise<boolean>
  /** Only the central account owner implements browser profile operations. */
  handleProfile?(request: import('node:http').IncomingMessage, response: import('node:http').ServerResponse, binding: AuthProfileBinding): Promise<void>
  /** The central gateway may mount one server-owned catalogue. */
  registerFeatureCatalog?(source: () => readonly AuthFeature[]): () => void
  getFeatureCatalog?(): readonly AuthFeature[]
}

/** Account-facing allocation status supplied by the installed system provisioner. */
export interface PersonalSystemStatus {
  ready: boolean
  bound: boolean
  state?: 'preparing' | 'ready' | 'failed' | 'desktop'
  url?: string
  errorCode?: string
}

/** Credential returned once to the HTTP cookie owner after a successful login. */
export interface AuthLogin extends AuthIdentity {
  readonly token: string
}

/** Deployment limits resolved by the hosting plugin before opening the account unit. */
export interface AuthOptions {
  readonly sessionMaxAgeMs: number
  readonly minPasswordLength: number
  readonly maxSessionsPerUser: number
  readonly maxUsers: number
  /** Process-local credential and a subject allocated by the trusted deployment. */
  readonly deploymentAdministrator?: AuthCredentials & { readonly id?: string }
  readonly now?: () => number
  /** Called synchronously when a session loses authority, including expiration. */
  readonly onSessionRevoked?: (sessionId: string) => void
  /** Runs after a durable account change; a failed notification closes admission. */
  readonly onAccountChanged?: (change: AuthAccountChange) => void | Promise<void>
}

/** Account enrollment input; usernames are case-insensitive ASCII account names. */
export interface AuthRegistration {
  readonly username: string
  readonly password: string
  readonly displayName?: string
}

/** Login input. Failure never distinguishes an unknown account from a wrong password. */
export interface AuthCredentials {
  readonly username: string
  readonly password: string
}

/** Password replacement requires the current session and current password. */
export interface AuthPasswordChange {
  readonly currentPassword: string
  readonly newPassword: string
}

/** Stable failures intended for localized presentation by the HTTP adapter. */
export type AuthErrorCode =
  | 'INVALID_USERNAME' | 'INVALID_DISPLAY_NAME' | 'WEAK_PASSWORD'
  | 'USERNAME_TAKEN' | 'REGISTRATION_LIMIT' | 'INVALID_CREDENTIALS'
  | 'APPROVAL_PENDING' | 'APPROVAL_REJECTED'
  | 'UNAUTHENTICATED' | 'AUTH_UNAVAILABLE' | 'MALFORMED_AUTH_STORAGE'
  | 'FORBIDDEN' | 'ACCOUNT_NOT_FOUND' | 'ACCOUNT_VERSION_CONFLICT'
  | 'INVALID_ACCOUNT_STATE' | 'LAST_ADMINISTRATOR' | 'ACCOUNT_PROTECTED' | 'INVALID_REQUEST' | 'BOOTSTRAP_CONFLICT'

/** Failure with a public code and HTTP status, without private diagnostic data. */
export class AuthError extends Error {
  constructor(readonly code: AuthErrorCode, readonly status: number) {
    super(code)
    this.name = 'AuthError'
  }
}
