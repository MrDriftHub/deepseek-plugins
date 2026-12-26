import { accountList } from '../repositories/account-list.js'
import { transition } from '../validators/account-transition.js'
/** Durable account authentication for one exclusively owned account registry. */
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import type { AccountRepository, RelatedWrite } from '../slots/persistence.js'
import { AuthError } from '../../contracts/identity.js'
import { createProviders } from '../slots/providers.js'
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from '../../contracts/password-policy.js'
import type { AccountDeletion, AccountLifecycleState, AuthAccountAction, AuthAccountChange, AuthAccountList, AuthAccountListOptions, AuthAuthorization, AuthCapability, AuthCredentials, AuthIdentity, AuthLogin, AuthOptions, AuthPasswordChange, AuthRegistration, AuthRole, AuthUser, ManagedAccount } from '../../contracts/identity.js'

import { derive, hashPassword, tokenHash } from './credentials.js'
import { type SessionRecord, type DeletedUserRecord, type UserRecord, ROOT_USERNAME, USERNAME, UUID, publicUser, managedAccount, parseUser, parseSession, parseDeletion } from '../repositories/records.js'

export { AuthError } from '../../contracts/identity.js'
export type { AuthUser, AuthSession, AuthIdentity, AuthLogin, AuthOptions, AuthCredentials, AuthRegistration, AuthPasswordChange, AuthErrorCode, AuthRole, AuthApproval, AuthCapability, AuthAuthorization, ManagedAccount, AuthAccountAction, AuthAccountState, AuthAccountListOptions, AuthAccountList, AuthAccountChange } from '../../contracts/identity.js'

/** The managed settings grant never confers platform operations. */
const MEMBER_CAPABILITIES: readonly AuthCapability[] = ['system.self.access']
const MEMBER_SETTINGS_CAPABILITIES: readonly AuthCapability[] = [...MEMBER_CAPABILITIES, 'system.self.settings']
const ADMIN_CAPABILITIES: readonly AuthCapability[] = [
  ...MEMBER_CAPABILITIES,
  'system.self.settings',
  'platform.settings.read', 'platform.settings.write', 'platform.users.read', 'platform.users.manage',
]

/** Serializes account mutations and keeps synchronous admission derived from committed records. */
export class AuthCore {
  private readonly users = new Map<string, UserRecord>()
  private readonly deletedUsers = new Map<string, DeletedUserRecord>()
  private readonly usernames = new Map<string, string>()
  private readonly sessions = new Map<string, SessionRecord>()
  private readonly now: () => number
  private tail: Promise<unknown> = Promise.resolve()
  private failed = false
  private authorityWritesFenced = false
  private closing = false
  private closed: Promise<void> | undefined
  private readonly external = createProviders()
  get providers() { return this.external.registry }
  private deploymentAdministratorId?: string
  private legacyDeploymentUsername?: string

  /** Derive public authority from durable, server-managed account state. */
  private authority(user: UserRecord): AuthAuthorization {
    const approved = !user.disabled && user.approval === 'approved'
    const capabilities = !approved ? [] : user.role === 'admin' ? ADMIN_CAPABILITIES
      : user.settingsAccess ? MEMBER_SETTINGS_CAPABILITIES : MEMBER_CAPABILITIES
    return {
      role: user.role, approval: user.approval, enabled: !user.disabled, version: user.version,
      capabilities,
    }
  }

  /** Read public account data for a trusted provisioner; this never authenticates a caller. */
  getUser(userId: string): AuthUser | undefined {
    this.ensureUsable()
    const user = this.users.get(userId)
    return user === undefined || user.disabled || user.approval !== 'approved' ? undefined : publicUser(user)
  }

  /** Trusted management read; its caller must authorize access to other accounts. */
  getAccount(userId: string): ManagedAccount | undefined {
    this.ensureUsable()
    const user = this.users.get(userId)
    if (user === undefined) return undefined
    return user.id === this.deploymentAdministratorId ? { ...managedAccount(user), protected: true } : managedAccount(user)
  }

  /** The deployment pins this subject independently of administratively promoted accounts. */
  getDeploymentAdministrator(): AuthUser | undefined {
    const id = this.deploymentAdministratorId
    return id === undefined ? undefined : this.getUser(id)
  }

  /** Unknown, unready and unavailable authority never proves that an account was deleted. */
  accountLifecycleState(accountId: string): AccountLifecycleState | undefined {
    if (this.failed || this.closing) return undefined
    const user = this.users.get(accountId)
    if (user !== undefined) return Object.freeze({
      kind: user.id === this.deploymentAdministratorId ? 'deployment-administrator' : 'member',
      status: !user.disabled && user.approval === 'approved' ? 'active' : 'disabled', revision: user.version,
    })
    const deleted = this.deletedUsers.get(accountId)
    return deleted === undefined ? undefined : Object.freeze({ kind: 'member', status: 'deleted', revision: deleted.version })
  }

  accountDeletions(): readonly AccountDeletion[] {
    if (this.failed || this.closing) return []
    return Object.freeze([...this.deletedUsers.values()].map(row => Object.freeze({ accountId: row.id, revision: row.version })))
  }

  /** Trusted management read. Counts cover the registry; total covers the filtered result. */
  directoryAccounts(): ManagedAccount[] {
    this.ensureUsable()
    return [...this.users.values()].filter(user => user.id !== this.deploymentAdministratorId).map(managedAccount)
  }

  listAccounts(options: AuthAccountListOptions = {}): AuthAccountList {
    this.ensureUsable()
    return accountList(this.users.values(), this.deploymentAdministratorId, options)
  }

  /** Resolve an already-proven server-side session id; callers must authenticate their own credential first. */
  getSession(sessionId: string): AuthIdentity | undefined {
    this.ensureUsable()
    for (const session of this.sessions.values()) if (session.id === sessionId && this.active(session, this.now())) {
      return this.identity(session)
    }
    return undefined
  }

  /** A Desktop cookie never becomes ordinary Web authority if its device association disappears. */
  isDesktopBrowserSession(sessionId: string): boolean {
    this.ensureUsable()
    for (const session of this.sessions.values()) if (session.id === sessionId) return session.desktopBrowser === true
    return false
  }

  /** Backfill the origin marker for a linked session issued by an older release. */
  markDesktopBrowserSession(sessionId: string): Promise<void> {
    return this.serialize(async () => {
      for (const [key, session] of this.sessions) if (session.id === sessionId && session.desktopBrowser !== true && this.active(session, this.now())) {
        const marked = { ...session, desktopBrowser: true as const }
        if (session.userId !== this.deploymentAdministratorId) await this.write(() => this.repository.saveSession(key, marked))
        this.sessions.set(key, marked)
        return
      }
    })
  }

  /** Authorize against current committed account state, never a cached client capability list. */
  authorizeSession(sessionId: string, capability: AuthCapability): AuthIdentity | undefined {
    const identity = this.getSession(sessionId)
    return identity?.authorization.capabilities.includes(capability) ? identity : undefined
  }

  /** Read current authority for trusted background work; a user id is never a login credential. */
  authorizeUser(userId: string, capability: AuthCapability): { user: AuthUser; authorization: AuthAuthorization } | undefined {
    this.ensureUsable()
    const user = this.users.get(userId)
    if (user === undefined) return undefined
    const authority = this.authority(user)
    return authority.capabilities.includes(capability) ? { user: publicUser(user), authorization: authority } : undefined
  }

  /** Trusted supervisor barrier: authorize and freeze role/credential writes in the same mutation queue. */
  fenceAuthority(sessionId: string, expectedAuthorizationVersion: number): Promise<AuthIdentity> {
    return this.serialize(async () => {
      this.ensureAuthorityWritable()
      const identity = this.authorizeSession(sessionId, 'platform.settings.write')
      if (!identity || identity.authorization.version !== expectedAuthorizationVersion) throw new AuthError('FORBIDDEN', 403)
      this.authorityWritesFenced = true
      return identity
    })
  }

  /** Trusted private abort/success cleanup only; no HTTP operation exposes this authority. */
  unfenceAuthority(): Promise<void> { return this.serialize(async () => { this.authorityWritesFenced = false }) }

  /** Trusted deployment-only creation; a fixed matching subject can be retried without replacing its password. */
  bootstrapAdministrator(input: AuthRegistration, subjectId?: string): Promise<ManagedAccount> {
    return this.serialize(async () => {
      this.ensureAuthorityWritable()
      const username = input.username.trim().toLowerCase()
      if (!USERNAME.test(username)) throw new AuthError('INVALID_USERNAME', 400)
      if (subjectId !== undefined && !UUID.test(subjectId)) throw new AuthError('INVALID_REQUEST', 400)
      if (this.users.size !== 0) {
        const existing = subjectId === undefined ? undefined : this.users.get(subjectId)
        if (existing?.username === username && existing.role === 'admin' && existing.approval === 'approved' && !existing.disabled) return managedAccount(existing)
        throw new AuthError('BOOTSTRAP_CONFLICT', 409)
      }
      const user = await this.createAccount(input, 'admin', 'approved', subjectId)
      await this.notifyAccountChange(user, 'bootstrap')
      return managedAccount(user)
    })
  }

  /** Account authority changes are checked and committed in the same serial queue. */
  manageAccount(
    actorSessionId: string, targetId: string, action: Exclude<AuthAccountAction, 'modify' | 'delete' | 'reset'>,
    expectedVersion: number, role?: AuthRole, guard?: () => void, related?: RelatedWrite,
  ): Promise<ManagedAccount> {
    return this.serialize(async () => {
      const { actor, user } = this.managedTarget(actorSessionId, targetId, expectedVersion, guard)
      const next = transition(user, action, role, this.now())
      this.protectLastAdministrator(user, next)
      return this.commitAccount(next, action, actor.user.id, related)
    })
  }

  /** Commit role and the one personal-settings grant together at one account version. */
  modifyManagedAccount(
    actorSessionId: string, targetId: string, expectedVersion: number, role: unknown, settingsAccess?: unknown,
  ): Promise<ManagedAccount> {
    return this.serialize(async () => {
      const { actor, user } = this.managedTarget(actorSessionId, targetId, expectedVersion)
      if ((role !== 'admin' && role !== 'member')
        || (settingsAccess !== undefined && typeof settingsAccess !== 'boolean')) throw new AuthError('INVALID_REQUEST', 400)
      if (user.approval !== 'approved') throw new AuthError('INVALID_ACCOUNT_STATE', 409)
      const next: UserRecord = { ...user, role, settingsAccess: settingsAccess === undefined ? user.settingsAccess : settingsAccess as boolean }
      this.protectLastAdministrator(user, next)
      if (user.role === role && user.settingsAccess === next.settingsAccess) return managedAccount(user)
      return this.commitAccount(next, 'modify', actor.user.id)
    })
  }

  /** Remove the account after its sessions and runtime authority have drained. */
  deleteManagedAccount(actorSessionId: string, targetId: string, expectedVersion: number, guard?: () => void, related?: RelatedWrite): Promise<void> {
    return this.serialize(async () => {
      const { actor, user } = this.managedTarget(actorSessionId, targetId, expectedVersion, guard)
      const disabled = { ...user, disabled: true }
      this.protectLastAdministrator(user, disabled)
      const version = user.version + 2
      if (!Number.isSafeInteger(version)) throw new AuthError('AUTH_UNAVAILABLE', 503)
      // The reversible phase fences resources and drains sessions before deletion can become visible.
      // This phase is independently durable even if deletion later fails.
      await this.commitAccount(disabled, 'disable', actor.user.id, related, false)
      const deletion: DeletedUserRecord = { format: 'account-deletion-v1', id: user.id, version }
      // One durable replacement both removes credentials and proves deletion on restart.
      await this.write(() => this.repository.deleteUser(deletion))
      this.users.delete(user.id)
      this.usernames.delete(user.username)
      this.deletedUsers.set(user.id, deletion)
      await this.notifyAccountChange(deletion, 'delete', actor.user.id, related?.auditByCaller)
    })
  }

  /** Persist the configured reset credential through the platform's credential provider. */
  setManagedResetPassword(
    actorSessionId: string, password: string,
    save: (password: string, authorizeCommit: () => void) => Promise<void>,
  ): Promise<void> {
    return this.serialize(async () => {
      this.managementActor(actorSessionId)
      this.validatePassword(password)
      await save(password, () => { this.managementActor(actorSessionId) })
    })
  }

  /** Replace the target account's password and revoke its current sessions. */
  resetManagedAccount(
    actorSessionId: string, targetId: string, expectedVersion: number,
    readPassword: () => Promise<string>, guard?: () => void, related?: RelatedWrite,
  ): Promise<ManagedAccount> {
    return this.serialize(async () => {
      this.managedTarget(actorSessionId, targetId, expectedVersion, guard)
      const initialPassword = await readPassword()
      this.validatePassword(initialPassword)
      const password = await hashPassword(initialPassword)
      const { actor, user } = this.managedTarget(actorSessionId, targetId, expectedVersion, guard)
      const credentialVersion = user.credentialVersion + 1
      if (!Number.isSafeInteger(credentialVersion)) throw new AuthError('AUTH_UNAVAILABLE', 503)
      const next = { ...user, password, credentialVersion }
      return this.commitAccount(next, 'reset', actor.user.id, related)
    })
  }

  private managementActor(actorSessionId: string, guard?: () => void): AuthIdentity {
    this.ensureAuthorityWritable()
    guard?.()
    const actor = this.authorizeSession(actorSessionId, guard ? 'system.self.access' : 'platform.users.manage')
    if (!actor) throw new AuthError('FORBIDDEN', 403)
    return actor
  }

  private managedTarget(actorSessionId: string, targetId: string, expectedVersion: number, guard?: () => void): { actor: AuthIdentity; user: UserRecord } {
    const actor = this.managementActor(actorSessionId, guard)
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) throw new AuthError('INVALID_REQUEST', 400)
    const user = this.users.get(targetId)
    if (!user) throw new AuthError('ACCOUNT_NOT_FOUND', 404)
    if (user.id === this.deploymentAdministratorId || user.username === ROOT_USERNAME) throw new AuthError('ACCOUNT_PROTECTED', 403)
    if (user.version !== expectedVersion) throw new AuthError('ACCOUNT_VERSION_CONFLICT', 409)
    return { actor, user }
  }

  private constructor(private readonly repository: AccountRepository, private readonly options: AuthOptions) {
    this.now = options.now ?? Date.now
  }

  /** Validate the snapshot before admitting any identity. */
  static async open(repository: AccountRepository, options: AuthOptions): Promise<AuthCore> {
    if (!Number.isSafeInteger(options.sessionMaxAgeMs) || options.sessionMaxAgeMs < 1
      || !Number.isSafeInteger(options.minPasswordLength) || options.minPasswordLength < MIN_PASSWORD_LENGTH || options.minPasswordLength > MAX_PASSWORD_LENGTH
      || !Number.isSafeInteger(options.maxSessionsPerUser) || options.maxSessionsPerUser < 1
      || !Number.isSafeInteger(options.maxUsers) || options.maxUsers < 1) throw new AuthError('AUTH_UNAVAILABLE', 503)
    const { deploymentAdministrator, ...limits } = options
    const core = new AuthCore(repository, limits)
    try {
      const state = await repository.load()
      for (const [key, value] of state.users) {
        const deletion = parseDeletion(key, value)
        if (core.users.has(key) || core.deletedUsers.has(key)) throw new AuthError('MALFORMED_AUTH_STORAGE', 503)
        if (deletion !== undefined) { core.deletedUsers.set(key, deletion); continue }
        const user = parseUser(key, value)
        if (core.usernames.has(user.username)) throw new AuthError('MALFORMED_AUTH_STORAGE', 503)
        core.users.set(key, user)
        core.usernames.set(user.username, key)
      }
      if (deploymentAdministrator) await core.attachDeploymentAdministrator(deploymentAdministrator)
      const sessionIds = new Set<string>()
      for (const [key, value] of state.sessions) {
        const session = parseSession(key, value)
        if (session.userId === core.deploymentAdministratorId) continue
        if (!core.users.has(session.userId) || sessionIds.has(session.id) || core.sessions.has(key)) throw new AuthError('MALFORMED_AUTH_STORAGE', 503)
        sessionIds.add(session.id)
        core.sessions.set(key, session)
      }
      return core
    } catch (error) {
      if (error instanceof AuthError) throw error
      throw new AuthError('AUTH_UNAVAILABLE', 503)
    }
  }

  /** Shadow only the trusted legacy subject. Leave old database bytes untouched for an operator-managed migration. */
  private async attachDeploymentAdministrator(config: NonNullable<AuthOptions['deploymentAdministrator']>): Promise<void> {
    const id = config.id ?? randomUUID()
    const username = config.username.trim().toLowerCase()
    if (!UUID.test(id)) throw new AuthError('INVALID_REQUEST', 400)
    if (this.deletedUsers.has(id)) throw new AuthError('BOOTSTRAP_CONFLICT', 409)
    if (!USERNAME.test(username)) throw new AuthError('INVALID_USERNAME', 400)
    this.validatePassword(config.password)
    const occupant = this.usernames.get(username)
    if (occupant !== undefined && occupant !== id) throw new AuthError('BOOTSTRAP_CONFLICT', 409)
    const legacy = this.users.get(id)
    const now = this.now()
    const user: UserRecord = {
      id, username, displayName: username, createdAt: legacy?.createdAt ?? now,
      password: await hashPassword(config.password), credentialVersion: 1, disabled: false,
      role: 'admin', approval: 'approved', reviewedAt: now, version: 1,
      settingsAccess: false,
    }
    if (legacy !== undefined) {
      this.usernames.delete(legacy.username)
      this.legacyDeploymentUsername = legacy.username
    }
    this.users.set(id, user)
    this.usernames.set(username, id)
    this.deploymentAdministratorId = id
  }

  /** Enroll a unique account; registration never grants access to an existing user's Host. */
  register(input: AuthRegistration, approval: 'pending' | 'approved' = 'pending'): Promise<AuthUser> {
    return this.serialize(async () => {
      this.ensureAuthorityWritable()
      const user = await this.createAccount(input, 'member', approval)
      if (approval === 'approved') await this.notifyAccountChange(user, 'approve')
      return publicUser(user)
    })
  }

  /** Verify a password and persist a new opaque session before returning its credential. */
  login(input: AuthCredentials, options?: { requireApproval: true }): Promise<AuthLogin> {
    return this.serialize(async () => {
      this.ensureAuthorityWritable()
      if (Buffer.byteLength(input.password, 'utf8') > 512) throw new AuthError('INVALID_CREDENTIALS', 401)
      const id = this.usernames.get(input.username.trim().toLowerCase())
      const user = id === undefined ? undefined : this.users.get(id)
      // Unknown accounts perform the same password work, without retaining a fake account.
      const salt = user?.password.salt ?? Buffer.alloc(16).toString('base64url')
      const digest = await derive(input.password, salt)
      const expected = user === undefined ? Buffer.alloc(32) : Buffer.from(user.password.digest, 'base64url')
      if (!timingSafeEqual(digest, expected) || user === undefined || user.disabled) throw new AuthError('INVALID_CREDENTIALS', 401)
      if (options?.requireApproval && user.approval !== 'approved') {
        throw new AuthError(user.approval === 'pending' ? 'APPROVAL_PENDING' : 'APPROVAL_REJECTED', 403)
      }
      if (user.approval === 'rejected') throw new AuthError('INVALID_CREDENTIALS', 401)
      return this.newSession(user)
    })
  }

  /** External verification runs outside the write queue. Recheck the local account when issuing a login. */
  async loginWithProvider(id: string, credential: string, origin: string, disconnected: AbortSignal): Promise<AuthLogin> {
    const { accountId, signal } = await this.external.verify(id, credential, origin, disconnected)
    return this.serialize(async () => {
      this.ensureAuthorityWritable()
      const user = this.users.get(accountId)
      if (signal.aborted || !user || user.id === this.deploymentAdministratorId || user.disabled || user.approval !== 'approved') {
        throw new AuthError('INVALID_CREDENTIALS', 401)
      }
      const result = await this.newSession(user)
      if (signal.aborted) {
        await this.removeSessions([tokenHash(result.token)!])
        throw new AuthError('AUTH_UNAVAILABLE', 503)
      }
      return result
    })
  }

  /** Issue a session only after a trusted server-side identity proof, such as device approval. */
  issueSession(userId: string, approvingSessionId: string, options?: { desktopBrowser: true }): Promise<AuthLogin> {
    return this.serialize(async () => {
      this.ensureAuthorityWritable()
      const identity = this.authorizeSession(approvingSessionId, 'system.self.access')
      const user = this.users.get(userId)
      if (identity?.user.id !== userId || user === undefined || user.disabled) throw new AuthError('UNAUTHENTICATED', 401)
      return this.newSession(user, options?.desktopBrowser)
    })
  }

  private async newSession(user: UserRecord, desktopBrowser?: true): Promise<AuthLogin> {
    const now = this.now()
    const existing = [...this.sessions.entries()].filter(([, session]) => session.userId === user.id)
    const valid = existing.filter(([, session]) => this.active(session, now)).sort((a, b) => a[1].createdAt - b[1].createdAt || a[1].id.localeCompare(b[1].id))
    const remove = new Set(existing.filter(([, session]) => !this.active(session, now)).map(([key]) => key))
    for (const [key] of valid.slice(0, Math.max(0, valid.length + 1 - this.options.maxSessionsPerUser))) remove.add(key)
    await this.removeSessions([...remove])
    const token = randomBytes(32).toString('base64url')
    const key = createHash('sha256').update(token, 'utf8').digest('hex')
    const session: SessionRecord = { id: randomUUID(), userId: user.id, credentialVersion: user.credentialVersion, authorizationVersion: user.version,
      createdAt: now, expiresAt: now + this.options.sessionMaxAgeMs, ...(desktopBrowser ? { desktopBrowser } : {}) }
    if (!Number.isSafeInteger(session.expiresAt)) throw new AuthError('AUTH_UNAVAILABLE', 503)
    if (user.id !== this.deploymentAdministratorId) await this.write(() => this.repository.saveSession(key, session))
    this.sessions.set(key, session)
    return { token, ...this.identity(session) }
  }

  /** Resolve only an active committed session; caller-supplied user IDs carry no authority. */
  resolveSession(token: string): AuthIdentity | undefined {
    this.ensureUsable()
    const key = tokenHash(token)
    if (key === undefined) return undefined
    const session = this.sessions.get(key)
    if (session === undefined) return undefined
    if (!this.active(session, this.now())) {
      this.sessions.delete(key)
      this.revoke(session.id)
      return undefined
    }
    return this.identity(session)
  }

  /** Revoke this credential durably; an absent credential is already logged out. */
  logout(token: string): Promise<void> {
    return this.serialize(async () => {
      const key = tokenHash(token)
      if (key !== undefined && this.sessions.has(key)) await this.removeSessions([key])
    })
  }

  /** Trusted server-only revocation by an already-authorized session id. Never expose an unverified caller's id directly through HTTP. */
  revokeSession(sessionId: string): Promise<void> {
    return this.serialize(() => this.removeSessionId(sessionId))
  }

  /** Replace the password and revoke every session, including the caller's session. */
  changePassword(token: string, input: AuthPasswordChange): Promise<void> {
    return this.replacePassword(() => this.resolveSession(token), input)
  }

  /** Trusted browser adapter: resolve the signed session proof again inside the write queue. */
  changePasswordForSession(prove: () => AuthIdentity | undefined, input: AuthPasswordChange): Promise<void> {
    return this.replacePassword(() => this.verifiedProfileSession(prove()), input)
  }

  /** Revoke the proven browser session. An absent session is already logged out. */
  logoutForSession(prove: () => AuthIdentity | undefined): Promise<void> {
    return this.serialize(async () => {
      const proven = prove()
      if (!proven) return
      const identity = this.verifiedProfileSession(proven)
      if (!identity) throw new AuthError('UNAUTHENTICATED', 401)
      await this.removeSessionId(identity.session.id)
    })
  }

  private verifiedProfileSession(proven: AuthIdentity | undefined): AuthIdentity | undefined {
    if (!proven) return undefined
    const current = this.authorizeSession(proven.session.id, 'system.self.access')
    return current?.user.id === proven.user.id && current.authorization.version === proven.authorization.version ? current : undefined
  }

  private removeSessionId(sessionId: string): Promise<void> {
    return this.removeSessions([...this.sessions.entries()].filter(([, session]) => session.id === sessionId).map(([key]) => key))
  }

  private replacePassword(resolveIdentity: () => AuthIdentity | undefined, input: AuthPasswordChange): Promise<void> {
    return this.serialize(async () => {
      this.ensureAuthorityWritable()
      const identity = resolveIdentity()
      if (identity === undefined) throw new AuthError('UNAUTHENTICATED', 401)
      if (identity.user.id === this.deploymentAdministratorId) throw new AuthError('ACCOUNT_PROTECTED', 403)
      const user = this.users.get(identity.user.id)!
      if (Buffer.byteLength(input.currentPassword, 'utf8') > 512
        || !timingSafeEqual(await derive(input.currentPassword, user.password.salt), Buffer.from(user.password.digest, 'base64url'))) throw new AuthError('INVALID_CREDENTIALS', 401)
      this.validatePassword(input.newPassword)
      const next = { ...user, password: await hashPassword(input.newPassword), credentialVersion: user.credentialVersion + 1 }
      if (!Number.isSafeInteger(next.credentialVersion)) throw new AuthError('AUTH_UNAVAILABLE', 503)
      const current = resolveIdentity()
      if (current?.session.id !== identity.session.id || current.user.id !== identity.user.id) throw new AuthError('UNAUTHENTICATED', 401)
      await this.replaceAccount(next)
    })
  }

  /** Trusted administration operation. HTTP enrollment never receives this capability. */
  disableUser(userId: string): Promise<void> {
    return this.serialize(async () => {
      this.ensureAuthorityWritable()
      const user = this.users.get(userId)
      if (user === undefined || user.disabled) return
      if (user.id === this.deploymentAdministratorId || user.username === ROOT_USERNAME) throw new AuthError('ACCOUNT_PROTECTED', 403)
      const next = { ...user, disabled: true }
      this.protectLastAdministrator(user, next)
      await this.commitAccount(next, 'disable')
    })
  }

  /** Stop admission and drain queued work. The provider owns storage lifetime. */
  close(): Promise<void> {
    if (this.closed !== undefined) return this.closed
    this.closing = true
    this.external.close()
    this.closed = this.tail.then(() => {
      const ids = [...this.sessions.values()].map(session => session.id)
      this.sessions.clear()
      this.revokeAll(ids)
    })
    return this.closed
  }

  private validatePassword(password: string): void {
    const length = [...password].length
    if (length < this.options.minPasswordLength || length > MAX_PASSWORD_LENGTH || Buffer.byteLength(password, 'utf8') > 512) throw new AuthError('WEAK_PASSWORD', 400)
  }

  private async createAccount(input: AuthRegistration, role: AuthRole, approval: ManagedAccount['approval'], subjectId?: string): Promise<UserRecord> {
    const username = input.username.trim().toLowerCase()
    if (!USERNAME.test(username)) throw new AuthError('INVALID_USERNAME', 400)
    if (role === 'member' && username === ROOT_USERNAME) throw new AuthError('USERNAME_TAKEN', 409)
    this.validatePassword(input.password)
    const displayName = (input.displayName ?? username).trim()
    if ([...displayName].length < 1 || [...displayName].length > 80 || /[\p{Cc}\p{Cf}]/u.test(displayName)) throw new AuthError('INVALID_DISPLAY_NAME', 400)
    if (username === this.legacyDeploymentUsername || this.usernames.has(username)) throw new AuthError('USERNAME_TAKEN', 409)
    const accountCount = this.users.size - (this.deploymentAdministratorId === undefined ? 0 : 1)
    if (accountCount >= this.options.maxUsers) throw new AuthError('REGISTRATION_LIMIT', 403)
    const now = this.now()
    const id = subjectId ?? randomUUID()
    if (this.users.has(id) || this.deletedUsers.has(id)) throw new AuthError('BOOTSTRAP_CONFLICT', 409)
    const user: UserRecord = {
      id, username, displayName, createdAt: now,
      password: await hashPassword(input.password), credentialVersion: 1, disabled: false, role, approval, version: 1,
      settingsAccess: false,
      ...(approval === 'approved' ? { reviewedAt: now } : {}),
    }
    await this.write(() => this.repository.saveUser(user))
    this.users.set(user.id, user)
    this.usernames.set(username, user.id)
    return user
  }

  private identity(session: SessionRecord): AuthIdentity {
    const user = this.users.get(session.userId)!
    return { user: publicUser(user), session: { id: session.id, expiresAt: session.expiresAt }, authorization: this.authority(user) }
  }

  private protectLastAdministrator(user: UserRecord, next: UserRecord): void {
    const administrator = (account: UserRecord): boolean => account.role === 'admin' && account.approval === 'approved' && !account.disabled
    if (administrator(user) && !administrator(next) && ![...this.users.values()].some(account => account.id !== user.id && administrator(account))) throw new AuthError('LAST_ADMINISTRATOR', 409)
  }

  /** Persist account changes and revoke prior logins before publishing any of them. */
  private async replaceAccount(next: UserRecord, related?: RelatedWrite): Promise<void> {
    await this.write(() => this.repository.saveUser(next, { revokeSessions: true, stage: related?.stage }))
    this.users.set(next.id, next)
    try { related?.committed() }
    finally {
      this.forgetSessions([...this.sessions].filter(([, session]) => session.userId === next.id).map(([key]) => key))
    }
  }

  private async commitAccount(next: UserRecord, reason: AuthAccountAction, actorId?: string, related?: RelatedWrite, auditByCaller = related?.auditByCaller): Promise<ManagedAccount> {
    next = { ...next, version: next.version + 1 }
    if (!Number.isSafeInteger(next.version)) throw new AuthError('AUTH_UNAVAILABLE', 503)
    await this.replaceAccount(next, related)
    await this.notifyAccountChange(next, reason, actorId, auditByCaller)
    return managedAccount(next)
  }

  private async notifyAccountChange(user: Pick<UserRecord, 'id' | 'version'>, reason: AuthAccountChange['reason'], actorId?: string, auditByCaller?: boolean): Promise<void> {
    try { await this.options.onAccountChanged?.({ userId: user.id, authorizationVersion: user.version, reason, ...(actorId === undefined ? {} : { actorId }) }, auditByCaller) }
    catch (_error) {
      // A post-commit observation cannot turn a completed deletion into a rejected operation.
      if (reason === 'delete') return
      this.failed = true
      const ids = [...this.sessions.values()].map(session => session.id)
      this.sessions.clear()
      this.revokeAll(ids)
      throw new AuthError('AUTH_UNAVAILABLE', 503)
    }
  }

  private active(session: SessionRecord, now: number): boolean {
    const user = this.users.get(session.userId)
    return session.expiresAt > now && user !== undefined && !user.disabled && user.approval !== 'rejected'
      && session.credentialVersion === user.credentialVersion && session.authorizationVersion === user.version
  }

  private ensureUsable(): void {
    if (this.failed || this.closing) throw new AuthError('AUTH_UNAVAILABLE', 503)
  }

  private ensureAuthorityWritable(): void { if (this.authorityWritesFenced) throw new AuthError('AUTH_UNAVAILABLE', 503) }

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    if (this.closing) return Promise.reject(new AuthError('AUTH_UNAVAILABLE', 503))
    const pending = this.tail.then(async () => { this.ensureUsable(); return operation() })
    this.tail = pending.catch(() => undefined)
    return pending
  }

  private async write(operation: () => Promise<void>): Promise<void> {
    try { await operation() }
    catch (error) {
      // A rejected transaction guard is a known rollback, not a storage fault.
      if (error instanceof Error && 'status' in error && (error.status === 403 || error.status === 409)) throw error
      // A failed medium write may have an unknown durable outcome; stop all admission.
      this.failed = true
      const ids = [...this.sessions.values()].map(session => session.id)
      this.sessions.clear()
      this.revokeAll(ids)
      if (error instanceof Error && 'code' in error && error.code === 'WRITE_OUTCOME_UNKNOWN') throw error
      throw new AuthError('AUTH_UNAVAILABLE', 503)
    }
  }

  private async removeSessions(keys: string[]): Promise<void> {
    if (keys.length === 0) return
    const persisted = keys.filter(key => this.sessions.get(key)?.userId !== this.deploymentAdministratorId)
    if (persisted.length > 0) await this.write(() => this.repository.removeSessions(persisted))
    this.forgetSessions(keys)
  }

  private forgetSessions(keys: string[]): void {
    const ids: string[] = []
    for (const key of keys) {
      const session = this.sessions.get(key)
      this.sessions.delete(key)
      if (session !== undefined) ids.push(session.id)
    }
    this.revokeAll(ids)
  }

  private revoke(id: string): void {
    this.revokeAll([id])
  }

  private revokeAll(ids: readonly string[]): void {
    let notificationFailed = false
    for (const id of ids) {
      try { this.options.onSessionRevoked?.(id) }
      catch (_error) {
        // Continue revoking the other Peers even when one hosting callback fails.
        notificationFailed = true
      }
    }
    if (notificationFailed) {
      this.failed = true
      throw new AuthError('AUTH_UNAVAILABLE', 503)
    }
  }
}
