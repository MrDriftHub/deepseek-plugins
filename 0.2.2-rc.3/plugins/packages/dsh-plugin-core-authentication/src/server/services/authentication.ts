import { SessionStreams } from '../events/session-streams.js'
import { profile } from '../routes/profile.js'
import { Service, type Context } from '@deepseek-ai/cordis'
import { createHash, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { AuthRepository } from '../slots/persistence.js'
import type { PeerAdmission, PeerScope, ConnectionIndexRequest, ConnectionTrustRequest } from '@deepseek-ai/dsh-client-connection'
import { AuthCore, AuthError, type AuthIdentity, type AuthUser } from './account-store.js'
import { authOrigin, type AuthConfig } from '../config/runtime.js'
import { AuthRateLimiter, HttpError, assertOrigin, cookieNameForOrigin, header, json, nativeWebOrigin, sessionCookie } from '../http/request.js'
import type { PersonalSystemStatus, AuthCapability, AuthProfileBinding } from '../../contracts/identity.js'
import { handleManagement } from '../routes/deployment.js'
import { recordAuth } from '../events/audit.js'

interface AuthPeer { peer: PeerScope; token: string; expiresAt: number }
interface Binding { userId: string; boundAt: number }
const DEFAULT_RESET_PASSWORD = '0'.repeat(12)

/** Verified identities for other plugins. Client-supplied user IDs never establish authority. */
export class UserAuthentication extends Service {
  private readonly streams: SessionStreams
  private readonly managementLimiter: AuthRateLimiter
  private readonly mutationLimiter: AuthRateLimiter
  private runningMutations = 0
  private readonly requestResolvers = new Set<(request: IncomingMessage) => AuthIdentity | undefined>()
  private readonly peers = new Map<string, AuthPeer>()
  private readonly identities = new WeakMap<PeerScope, AuthPeer>()
  private readonly disposals = new Set<Promise<void>>()
  private binding: Binding | undefined
  private bindingTail: Promise<void> = Promise.resolve()
  private bindingFailed = false
  private stopped = false
  private authHandler?: (request: IncomingMessage, response: ServerResponse) => Promise<void>

  constructor(ctx: Context, readonly core: AuthCore, private readonly repository: AuthRepository, private readonly config: AuthConfig, private readonly proxySecret?: string,
    private readonly managementAllowed: (id: string) => boolean = () => false,
    private readonly httpOrigins?: ReadonlySet<string>) {
    super(ctx, 'userAuth')
    this.streams = new SessionStreams(core, config)
    this.managementLimiter = new AuthRateLimiter({ ...config, rateLimit: config.rateLimit * config.maxSessionsPerUser })
    this.mutationLimiter = new AuthRateLimiter(config)
  }

  /** Load the explicit owner assignment separately from the central account registry. */
  async initialize(): Promise<void> {
    if (this.config.admission === 'native') return
    const saved = await this.repository.loadBinding()
    if (saved === null) return
    if (typeof saved !== 'object' || saved === null || !('userId' in saved) || !('boundAt' in saved)
      || typeof saved.userId !== 'string' || !/^[0-9a-f-]{36}$/.test(saved.userId)
      || typeof saved.boundAt !== 'number' || !Number.isSafeInteger(saved.boundAt)) throw new HttpError('INVALID_HOST_BINDING', 503)
    this.binding = { userId: saved.userId, boundAt: saved.boundAt }
  }

  /** The single account assigned this Host. It does not imply ownership of any other Host. */
  get hostUserId(): string | undefined { return this.binding?.userId }
  /** Verify a live login bound to the configured deployment subject, independent of business roles. */
  isDeploymentAccount(id: string): boolean { return id === this.core.getDeploymentAdministrator()?.id }
  isDeploymentAdministrator(peer: PeerScope): boolean {
    const identity = this.identityOf(peer)
    return identity !== undefined && this.isDeploymentAccount(identity.user.id)
  }

  listActiveAccounts(peer: PeerScope) {
    const actor = this.identityOf(peer)
    if (!actor || !actor.authorization.capabilities.includes('platform.users.read')) return []
    const users: { id: string; username: string }[] = []
    const deployment = this.core.getDeploymentAdministrator()
    if (deployment) users.push({ id: deployment.id, username: deployment.username })
    for (let page = 1; ; page++) {
      const { items, total } = this.core.listAccounts({ page, pageSize: 100, state: 'available' })
      users.push(...items.map(({ id, username }) => ({ id, username })))
      if (page * 100 >= total) return users
    }
  }
  getUser(userId: string): AuthUser | undefined { return this.core.getUser(userId) }
  hasAccount(userId: string): boolean { return this.core.getAccount(userId) !== undefined }
  resolveSessionId(sessionId: string): AuthIdentity | undefined { return this.core.getSession(sessionId) }
  authorizeSession(sessionId: string, capability: AuthCapability): AuthIdentity | undefined { return this.core.authorizeSession(sessionId, capability) }
  authorizeUser(userId: string, capability: AuthCapability) { return this.core.authorizeUser(userId, capability) }

  registerRequestIdentityResolver(resolver: (request: IncomingMessage) => AuthIdentity | undefined): () => void {
    return this.ctx.effect(() => { this.requestResolvers.add(resolver); return () => { this.requestResolvers.delete(resolver) } })
  }

  webOrigin(request: ConnectionTrustRequest): URL | undefined {
    return this.config.admission === 'native' ? nativeWebOrigin(request, this.proxySecret, this.httpOrigins) : authOrigin(this.config.publicOrigin)
  }

  /** Use the same origin guard for native transport, entry redirects and authentication endpoints. */
  checkedWebOrigin(request: ConnectionIndexRequest, allowEntryDocument = false): URL | undefined {
    const origin = this.webOrigin(request)
    if (origin === undefined) return undefined
    try { assertOrigin(request, origin, request.method === 'POST', allowEntryDocument) }
    catch { return undefined }
    return origin
  }

  resolveManagementRequest(request: IncomingMessage): AuthIdentity | undefined {
    if (this.stopped || this.bindingFailed) return undefined
    const canonical = this.webOrigin(request)
    if (canonical && (this.config.admission === 'native' || header(request, 'host') === canonical.host)) {
      assertOrigin(request, canonical, request.method !== 'GET' && request.method !== 'HEAD')
      return this.resolveRequest(request) ?? this.ctx.get('desktopAuth')?.resolve(request)
    }
    for (const resolver of this.requestResolvers) {
      const proven = resolver(request)
      if (!proven) continue
      const current = this.core.getSession(proven.session.id)
      if (current?.user.id === proven.user.id) return current
    }
    return undefined
  }

  /** Share the existing HTTP mutation budget across both browser origins. */
  async withMutation(request: IncomingMessage, run: () => Promise<void>): Promise<void> {
    this.mutationLimiter.take(request.socket.remoteAddress ?? 'unknown')
    if (this.runningMutations >= this.config.maxConcurrentRequests) throw new HttpError('RATE_LIMITED', 429)
    this.runningMutations++
    try { await run() } finally { this.runningMutations-- }
  }

  /** Account actions derive authority from the browser credential supplied by a trusted origin adapter. */
  async handleProfile(request: IncomingMessage, response: ServerResponse, binding: AuthProfileBinding): Promise<void> {
    return profile(this.ctx, this, this.config, request, response, binding, () => !this.stopped && !this.bindingFailed)
  }

  watchIdentity(response: ServerResponse, identity: AuthIdentity, capability: 'system.self.settings' | 'platform.users.read'): void {
    this.streams.watchIdentity(response, identity, capability)
  }

  async readResetPassword(): Promise<string> {
    return (await this.repository.readResetPassword()) ?? DEFAULT_RESET_PASSWORD
  }

  handleManagement(request: IncomingMessage, response: ServerResponse, identity: AuthIdentity): Promise<boolean> {
    if (!this.managementAllowed(identity.user.id)
      || !this.core.authorizeSession(identity.session.id, 'platform.users.read')) return Promise.reject(new AuthError('FORBIDDEN', 403))
    this.managementLimiter.take(identity.user.id)
    if ((request.url ?? '').split('?')[0] === '/auth/manage/v1/watch' && request.method === 'GET') {
      this.watchIdentity(response, identity, 'platform.users.read')
      return Promise.resolve(true)
    }
    return handleManagement(request, response, identity, this.core, this.config, {
      storePassword: async (password, authorizeCommit) => {
        await this.repository.saveResetPassword(password, authorizeCommit)
        recordAuth(this.ctx, 'account.reset-credential', 'success', identity.user.id,
          { req: request, actorName: identity.user.username, status: 200 })
      },
    })
  }

  /** Resolve a login cookie without granting access to this Host's application data. */
  resolveRequest(request: ConnectionTrustRequest): AuthIdentity | undefined {
    if (this.stopped || this.bindingFailed) return undefined
    const origin = this.webOrigin(request)
    if (origin === undefined) return undefined
    const token = sessionCookie(request, cookieNameForOrigin(origin))
    return token === undefined ? undefined : this.core.resolveSession(token)
  }

  registerAuthHandler(handler: (request: IncomingMessage, response: ServerResponse) => Promise<void>): void {
    if (this.authHandler) throw new Error('Authentication routes are already registered')
    this.authHandler = handler
  }

  async handleAuth(request: IncomingMessage, response: ServerResponse): Promise<boolean> {
    const target = request.url ?? '/'
    if (!/^\/auth(?:[/?]|$)/.test(target)) return false
    if (!this.authHandler || this.stopped) json(response, 503, { error: { code: 'AUTH_UNAVAILABLE' } })
    else await this.authHandler(request, response)
    return true
  }

  /** Resolve only a live Peer admitted by this authentication provider. */
  identityOf(peer: PeerScope): AuthIdentity | undefined {
    if (this.stopped || this.bindingFailed || peer.signal.aborted) return undefined
    const record = this.identities.get(peer)
    if (record === undefined) return undefined
    const identity = this.core.resolveSession(record.token)
    if (peer.principal.kind === 'dshAccount') {
      if (this.config.admission !== 'native' || identity === undefined || identity.user.id !== peer.principal.accountId
        || identity.session.id !== peer.principal.sessionId) return undefined
      return this.core.authorizeSession(identity.session.id, 'system.self.access')
    }
    return identity?.user.id === this.binding?.userId ? identity : undefined
  }

  admitNative(request: ConnectionTrustRequest): PeerAdmission {
    if (this.config.admission !== 'native' || this.stopped || this.bindingFailed) return { rejection: 401 }
    const origin = this.checkedWebOrigin(request)
    if (origin === undefined) return { rejection: 403 }
    const token = sessionCookie(request, cookieNameForOrigin(origin))
    if (token === undefined) return { rejection: 401 }
    try {
      const identity = this.core.resolveSession(token)
      if (identity === undefined) return { rejection: 401 }
      const sessionId = identity.session.id
      if (!this.core.authorizeSession(sessionId, 'system.self.access')) return { rejection: 403 }
      let record = this.peers.get(sessionId)
      if (record === undefined) {
        const peer = this.ctx.connection.createPeer({ principal: { kind: 'dshAccount', accountId: identity.user.id, sessionId } })
        record = { peer, token, expiresAt: identity.session.expiresAt }
        this.peers.set(sessionId, record)
        this.identities.set(peer, record)
      }
      return record.peer.signal.aborted ? { rejection: 401 } : { peer: record.peer }
    } catch {
      return { rejection: 401 }
    }
  }

  /** Read the authenticated user of the current Remote invocation; refuses unassociated owner Peers. */
  requireUser(): AuthUser {
    const peer = 'invocation' in this.ctx ? this.ctx.invocation?.peer : undefined
    const identity = peer === undefined ? undefined : this.identityOf(peer)
    if (identity === undefined) throw new AuthError('UNAUTHENTICATED', 401)
    return identity.user
  }

  /** Supply a per-session owner Peer only for this Host's explicitly assigned account. */
  admit(request: ConnectionTrustRequest): { peer: PeerScope } | { rejection: 401 | 403 } {
    if (this.config.admission === 'native' || this.stopped || this.bindingFailed) return { rejection: 401 }
    const origin = authOrigin(this.config.publicOrigin)
    if (header(request, 'host') !== origin.host) return { rejection: 403 }
    const token = sessionCookie(request, this.cookieName)
    if (token === undefined) return { rejection: 401 }
    let identity: AuthIdentity | undefined
    try { identity = this.core.resolveSession(token) }
    catch { return { rejection: 401 } }
    if (identity === undefined) return { rejection: 401 }
    if (!this.core.authorizeSession(identity.session.id, 'system.self.access')) return { rejection: 403 }
    // A deployment binding alone never grants the platform owner's unrestricted Remote surface.
    if (!this.core.authorizeSession(identity.session.id, 'platform.settings.read')) return { rejection: 403 }
    if (identity.user.id !== this.binding?.userId) return { rejection: 403 }
    let record = this.peers.get(identity.session.id)
    if (record === undefined) {
      record = { peer: this.ctx.connection.createPeer({ principal: { kind: 'owner' } }), token, expiresAt: identity.session.expiresAt }
      this.peers.set(identity.session.id, record)
      this.identities.set(record.peer, record)
    }
    return record.peer.signal.aborted ? { rejection: 401 } : { peer: record.peer }
  }

  /** Opaque credential cookie name, isolated from the legacy launch-token cookie. */
  get cookieName(): string { return this.config.publicOrigin.startsWith('https:') ? '__Host-dsh_auth' : 'dsh_auth_dev' }

  /** Clear session-owned Gateway streams when authority ends. */
  revokePeer(sessionId: string): void {
    // A failing subscriber must not leave the just-revoked RC socket or Peer alive.
    this.disposePeer(sessionId)
    this.streams.revoke(sessionId)
    this.ctx.emit('user-auth/session-revoked', sessionId)
  }

  private disposePeer(sessionId: string): void {
    const record = this.peers.get(sessionId)
    if (record === undefined) return
    this.peers.delete(sessionId)
    this.identities.delete(record.peer)
    const pending = record.peer.dispose()
    this.disposals.add(pending)
    void pending.finally(() => this.disposals.delete(pending)).catch(() => {
      this.bindingFailed = true
      this.ctx.logger.error('Revoked account connection could not finish cleanup')
    })
  }

  /** Expire admitted Peers even when no further HTTP request arrives. */
  sweep(): void {
    for (const [id, record] of this.peers) {
      try { if (this.core.resolveSession(record.token) === undefined) this.revokePeer(id) }
      catch { this.revokePeer(id) }
    }
  }

  /** Wait for tracked connection cleanup during authority changes and Host shutdown. */
  async drainRevocations(): Promise<void> { await Promise.all(this.disposals) }

  /** Public account status never includes a token, password hash or another user's assignment. */
  async status(identity: AuthIdentity): Promise<object> {
    const authorized = this.core.authorizeSession(identity.session.id, 'system.self.access')
    let system: PersonalSystemStatus = { ready: false, bound: false }
    if (authorized !== undefined) {
      // Native admission opens the central app. SSH readiness belongs to workspace operations.
      system = this.config.admission === 'native'
        ? { ready: true, bound: false, state: 'ready', url: '/' }
        : await this.ctx.waterfall('user-auth/system-status', authorized, async () => ({ ready: !this.bindingFailed && this.binding?.userId === authorized.user.id, bound: this.binding !== undefined }))
    }
    const restrictedLogin = identity.authorization.approval === 'pending'
    return { user: identity.user, session: identity.session, authorization: identity.authorization, system,
      ...(this.core.getDeploymentAdministrator()?.id === identity.user.id ? { passwordManagedByDeployment: true } : {}),
      ...(restrictedLogin ? { restrictedLogin } : {}) }
  }

  /** Assign this unowned Host using an out-of-band deployment credential; never first-registration wins. */
  claim(identity: AuthIdentity, code: string, token: string): Promise<void> {
    const bindings = this.repository
    if (this.config.admission === 'native') return Promise.reject(new HttpError('NOT_FOUND', 404))
    const pending = this.bindingTail.then(async () => {
      if (this.stopped || this.bindingFailed) throw new HttpError('AUTH_UNAVAILABLE', 503)
      if (!this.core.authorizeSession(identity.session.id, 'system.self.access')) throw new AuthError('FORBIDDEN', 403)
      if (this.binding !== undefined) throw new HttpError('HOST_ALREADY_BOUND', 409)
      const secret = process.env[this.config.claimCodeRef]
      if (secret === undefined || secret.length < 32 || code.length > 512) throw new HttpError('INVALID_CLAIM_CODE', 403)
      const digest = (value: string): Buffer => createHash('sha256').update(value).digest()
      if (!timingSafeEqual(digest(secret), digest(code))) throw new HttpError('INVALID_CLAIM_CODE', 403)
      if (this.core.resolveSession(token)?.session.id !== identity.session.id) throw new AuthError('UNAUTHENTICATED', 401)
      const binding = { userId: identity.user.id, boundAt: Date.now() }
      try { await bindings.saveBinding(binding) }
      catch { this.bindingFailed = true; throw new HttpError('AUTH_UNAVAILABLE', 503) }
      this.binding = binding
    })
    this.bindingTail = pending.catch(() => undefined)
    return pending
  }

  /** Stop admission before releasing all per-session Peers. */
  async close(): Promise<void> {
    this.stopped = true
    this.streams.close()
    for (const id of this.peers.keys()) this.revokePeer(id)
    await Promise.allSettled([this.drainRevocations(), this.bindingTail])
    await this.core.close()
  }
}

/** Credentials, Connection and durable storage must be ready before this provider mounts. */
