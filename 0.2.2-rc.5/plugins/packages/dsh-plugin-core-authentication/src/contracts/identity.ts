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

export interface AccountLifecycle {
  state(accountId: string): AccountLifecycleState | undefined
  deletions(): readonly AccountDeletion[]
}

// Authentication owns only account admission, personal settings and deployment operations.
export type AuthCapability =
  | 'system.self.access' | 'system.self.settings'
  | 'platform.settings.read' | 'platform.settings.write'
  | 'platform.users.read' | 'platform.users.manage'

export interface AuthState {
  readonly role: AuthRole
  readonly approval: AuthApproval
  readonly enabled: boolean
  readonly version: number
  readonly capabilities: readonly AuthCapability[]
}

/** Current server-derived authority; client copies never authorize an operation. */
export type AuthAuthorization = AuthState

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
  isDeploymentAccount(accountId: string): boolean
  isDeploymentAdministrator(peer: import('@deepseek-ai/dsh-client-connection').PeerScope): boolean
  listActiveAccounts(peer: import('@deepseek-ai/dsh-client-connection').PeerScope): readonly { id: string; username: string }[]
  /** Internal deployment check also counts disabled and pending accounts. */
  hasAccount?(userId: string): boolean
  resolveSessionId(sessionId: string): AuthIdentity | undefined
  authorizeSession(sessionId: string, capability: AuthCapability): AuthIdentity | undefined
  /** Trusted provisioner read; this does not authenticate an HTTP caller. */
  authorizeUser(userId: string, capability: AuthCapability): { user: AuthUser; authorization: AuthAuthorization } | undefined
  checkedWebOrigin(request: import('@deepseek-ai/dsh-client-connection').ConnectionTrustRequest, allowEntryDocument?: boolean): URL | undefined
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
  readonly onAccountChanged?: (change: AuthAccountChange, auditByCaller?: boolean) => void | Promise<void>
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
