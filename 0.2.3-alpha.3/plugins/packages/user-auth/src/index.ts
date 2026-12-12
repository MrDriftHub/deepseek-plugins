import { Service, type Context } from '@deepseek-ai/cordis'
import { createHash, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { credentialKey, credentialRef } from '@deepseek-ai/dsh-credentials'
import { storageBackendServiceKey, type KvUnit } from '@deepseek-ai/dsh-storage'
import type { PeerAdmission, PeerScope, ConnectionTrustRequest } from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { AuthCore, AuthError, type AuthIdentity, type AuthUser } from './core.js'
import { Config, authOrigin, type AuthConfig } from './config.js'
import { AuthRateLimiter, HttpError, assertOrigin, cookieNameForOrigin, cookieValue, fields, header, json, nativeWebOrigin, readJson, sessionCookie } from './http.js'
import { DesktopAuthentication } from './desktop.js'
import type { UserIdentityService, PersonalSystemStatus, AuthAuthorization, AuthCapability, AuthAccountChange, AuthFeature, AuthProfileBinding, AuthState, AccountLifecycleV1 } from './types.js'
import { handleManagement } from './management.js'
import { mountIdentityControl } from './control.js'
import { publishAccountChange } from './revocation.js'
import { accountAsset, type AccountSlotsV1 } from './appearance.js'

export type { AccountSlotsV1 } from './appearance.js'

export { Config, AuthCore, AuthError, DesktopAuthentication }
export type { DesktopIdentity } from './desktop.js'
export type { AuthConfig, AuthIdentity, AuthUser }
export type { AuthSession, AuthOptions } from './core.js'
export type { UserIdentityService, PersonalSystemStatus } from './types.js'
export type { AuthAuthorization, AuthCapability, AuthAccountChange, AuthFeature, AuthProfileBinding, AuthState, DesktopBrowserBinding, ManagedAccount } from './types.js'
export type { AccountDeletion, AccountLifecycleState, AccountLifecycleV1 } from './types.js'

export const accountLifecycleKey = 'platform.accountLifecycle.v1'

declare module '@deepseek-ai/cordis' {
  interface Context { userAuth: UserIdentityService; [accountLifecycleKey]: AccountLifecycleV1 }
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
  }
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface PrincipalMap {
    readonly dshAccount: { readonly kind: 'dshAccount'; readonly accountId: string; readonly sessionId: string }
  }
}

interface AuthPeer { peer: PeerScope; token: string; expiresAt: number }
interface Binding { userId: string; boundAt: number }
const RESET_PASSWORD_KEY = credentialKey('user-authentication', 'initial-password')
const DEFAULT_RESET_PASSWORD = '0'.repeat(12)

/** The published account state; the compatibility feature projection is deliberately omitted. */
function stateOf(authorization: AuthAuthorization): AuthState {
  const { role, approval, enabled, version, capabilities } = authorization
  return { role, approval, enabled, version, capabilities }
}

/** Verified identities for other plugins. Client-supplied user IDs never establish authority. */
export class UserAuthentication extends Service {
  private featureCatalog: { read(): readonly AuthFeature[] } | undefined
  private readonly identityStreams = new Map<string, Set<{ close(): void }>>()
  private identityStreamCount = 0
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

  constructor(ctx: Context, readonly core: AuthCore, private readonly bindingUnit: KvUnit | undefined, private readonly config: AuthConfig, private readonly proxySecret?: string) {
    super(ctx, 'userAuth')
    this.managementLimiter = new AuthRateLimiter({ ...config, rateLimit: config.rateLimit * config.maxSessionsPerUser })
    this.mutationLimiter = new AuthRateLimiter(config)
    this.core.setFeatureCatalog(() => this.getFeatureCatalog())
  }

  /** Load the explicit owner assignment separately from the central account registry. */
  async initialize(): Promise<void> {
    if (this.bindingUnit === undefined) return
    const state = await this.bindingUnit.loadAll()
    if (Object.keys(state.tables).length !== 0) throw new HttpError('INVALID_HOST_BINDING', 503)
    const saved = state.global
    if (saved === null) return
    if (typeof saved !== 'object' || saved === null || !('userId' in saved) || !('boundAt' in saved)
      || typeof saved.userId !== 'string' || !/^[0-9a-f-]{36}$/.test(saved.userId)
      || typeof saved.boundAt !== 'number' || !Number.isSafeInteger(saved.boundAt)) throw new HttpError('INVALID_HOST_BINDING', 503)
    this.binding = { userId: saved.userId, boundAt: saved.boundAt }
  }

  /** The single account assigned this Host. It does not imply ownership of any other Host. */
  get hostUserId(): string | undefined { return this.binding?.userId }
  getUser(userId: string): AuthUser | undefined { return this.core.getUser(userId) }
  hasAccount(userId: string): boolean { return this.core.getAccount(userId) !== undefined }
  resolveSessionId(sessionId: string): AuthIdentity | undefined { return this.core.getSession(sessionId) }
  authorizeSession(sessionId: string, capability: AuthCapability): AuthIdentity | undefined { return this.core.authorizeSession(sessionId, capability) }
  authorizeUser(userId: string, capability: AuthCapability) { return this.core.authorizeUser(userId, capability) }

  registerFeatureCatalog(source: () => readonly AuthFeature[]): () => void {
    if (this.featureCatalog) throw new Error('Feature catalogue is already registered')
    const catalog = { read: source }
    this.featureCatalog = catalog
    return () => { if (this.featureCatalog === catalog) this.featureCatalog = undefined }
  }
  getFeatureCatalog(): readonly AuthFeature[] { return this.featureCatalog?.read() ?? [] }

  registerRequestIdentityResolver(resolver: (request: IncomingMessage) => AuthIdentity | undefined): () => void {
    return this.ctx.effect(() => { this.requestResolvers.add(resolver); return () => { this.requestResolvers.delete(resolver) } })
  }

  webOrigin(request: ConnectionTrustRequest): URL | undefined {
    return this.config.admission === 'native' ? nativeWebOrigin(request, this.proxySecret) : authOrigin(this.config.publicOrigin)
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
    try {
      const origin = new URL(binding.origin)
      const headers = request.headersDistinct
      if (headers.host?.length !== 1 || (headers.origin?.length ?? 0) > 1 || (headers['sec-fetch-site']?.length ?? 0) > 1) throw new HttpError('FORBIDDEN', 403)
      assertOrigin(request, origin, request.method === 'POST')
      const path = request.url
      const read = path === '/auth/profile/v1/me'
      const password = path === '/auth/profile/v1/password'
      if (!read && !password && path !== '/auth/profile/v1/logout') throw new HttpError('NOT_FOUND', 404)
      if (request.method !== (read ? 'GET' : 'POST')) throw new HttpError('METHOD_NOT_ALLOWED', 405)

      const resolve = (): AuthIdentity | undefined => {
        if (this.stopped || this.bindingFailed) throw new AuthError('AUTH_UNAVAILABLE', 503)
        const proven = binding.resolve()
        if (!proven) return undefined
        const current = this.core.getSession(proven.session.id)
        if (!current) return undefined
        if (current.user.id !== proven.user.id || current.authorization.version !== proven.authorization.version) throw new AuthError('UNAUTHENTICATED', 401)
        if (!current.authorization.capabilities.includes('system.self.access')) throw new AuthError('FORBIDDEN', 403)
        const desktop = this.ctx.get('desktopAuth')
        if (!desktop && !this.core.isDesktopBrowserSession(current.session.id)) return current
        const bound = desktop?.resolveBrowserIdentity(current)
        if (!bound) throw new AuthError('UNAUTHENTICATED', 401)
        return bound
      }
      if (read) {
        const identity = resolve()
        if (!identity) throw new AuthError('UNAUTHENTICATED', 401)
        const { username, displayName } = identity.user
        json(response, 200, { username, displayName, role: identity.authorization.role,
          ...(this.core.getDeploymentAdministrator()?.id === identity.user.id ? { passwordManagedByDeployment: true } : {}) })
        return
      }
      if (password && !resolve()) throw new AuthError('UNAUTHENTICATED', 401)

      await this.withMutation(request, async () => {
        const body = await readJson(request, this.config)
        if (password) {
          const values = fields(body, ['currentPassword', 'newPassword'])
          await this.core.changePasswordForSession(resolve, { currentPassword: values.currentPassword!, newPassword: values.newPassword! })
          await this.drainRevocations()
        } else {
          fields(body, [])
          await this.core.logoutForSession(resolve)
        }
        const loginUrl = this.config.admission === 'native' ? '/auth/login' : new URL('/auth/login', this.config.publicOrigin).href
        json(response, 200, { ok: true, loginUrl }, { 'set-cookie': cookieValue(binding.cookieName, '', 0, origin.protocol === 'https:') })
      })
    } catch (error) {
      if (response.destroyed || response.headersSent) return
      const known = error instanceof AuthError || error instanceof HttpError
      json(response, known ? error.status : 503, { error: { code: known ? error.code : 'AUTH_UNAVAILABLE' } })
    }
  }

  /** Watch one current session. The event only prompts a new authorization read. */
  watchIdentity(response: ServerResponse, identity: AuthIdentity, capability: 'feature.settings' | 'platform.users.read'): void {
    const current = this.core.authorizeSession(identity.session.id, capability)
    if (!current || current.user.id !== identity.user.id) throw new AuthError('FORBIDDEN', 403)
    const streams = this.identityStreams.get(current.session.id) ?? new Set<{ close(): void }>()
    if (streams.size >= 8 || this.identityStreamCount >= this.config.maxRateKeys) throw new HttpError('RATE_LIMITED', 429)
    response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-accel-buffering': 'no' })
    response.write(': connected\n\n')
    let closed = false
    const close = (): void => {
      if (closed) return
      closed = true
      clearInterval(timer)
      clearTimeout(expiry)
      streams.delete(stream)
      this.identityStreamCount--
      if (streams.size === 0) this.identityStreams.delete(current.session.id)
      response.end()
    }
    const invalidate = (): void => {
      if (!response.destroyed) response.write('event: identity-changed\ndata: {}\n\n')
      close()
    }
    const timer = setInterval(() => {
      try {
        if (!this.core.authorizeSession(current.session.id, capability)) invalidate()
        else if (!response.destroyed) response.write(': alive\n\n')
      } catch { invalidate() }
    }, 15000)
    const expire = (): void => {
      if (Date.now() >= current.session.expiresAt) invalidate()
      else {
        expiry = setTimeout(expire, Math.min(2147483647, current.session.expiresAt - Date.now()))
        expiry.unref()
      }
    }
    let expiry = setTimeout(expire, Math.min(2147483647, Math.max(1, current.session.expiresAt - Date.now())))
    timer.unref()
    expiry.unref()
    response.once('close', close)
    response.once('error', close)
    const stream = { close: invalidate }
    streams.add(stream)
    this.identityStreamCount++
    this.identityStreams.set(current.session.id, streams)
  }

  handleManagement(request: IncomingMessage, response: ServerResponse, identity: AuthIdentity): Promise<boolean> {
    if (!this.core.authorizeSession(identity.session.id, 'platform.users.read')) return Promise.reject(new AuthError('FORBIDDEN', 403))
    this.managementLimiter.take(identity.user.id)
    if ((request.url ?? '').split('?')[0] === '/auth/manage/v1/watch' && request.method === 'GET') {
      this.watchIdentity(response, identity, 'platform.users.read')
      return Promise.resolve(true)
    }
    return handleManagement(request, response, identity, this.core, this.config, {
      readPassword: async () => {
        const stored = await this.ctx.credentials.readRecord(RESET_PASSWORD_KEY)
        if (stored === undefined) return DEFAULT_RESET_PASSWORD
        if (stored.kind !== 'grant' || typeof stored.payload !== 'object' || stored.payload === null
          || !('password' in stored.payload) || typeof stored.payload.password !== 'string') throw new AuthError('AUTH_UNAVAILABLE', 503)
        return stored.payload.password
      },
      storePassword: async (password, authorizeCommit) => {
        await this.ctx.credentials.modifyRecord(RESET_PASSWORD_KEY, async () => {
          authorizeCommit()
          return { kind: 'grant', payload: { password } }
        })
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
    const origin = this.webOrigin(request)
    if (origin === undefined) return { rejection: 403 }
    try { assertOrigin(request, origin, 'method' in request && request.method === 'POST') }
    catch { return { rejection: 403 } }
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
    for (const stream of this.identityStreams.get(sessionId) ?? []) stream.close()
    this.ctx.emit('user-auth/session-revoked', sessionId)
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
    const restrictedLogin = this.config.admission === 'gateway' && identity.authorization.approval === 'pending'
    return { user: identity.user, session: identity.session, authorization: identity.authorization, system,
      ...(this.core.getDeploymentAdministrator()?.id === identity.user.id ? { passwordManagedByDeployment: true } : {}),
      ...(restrictedLogin ? { restrictedLogin } : {}) }
  }

  /** Assign this unowned Host using an out-of-band deployment credential; never first-registration wins. */
  claim(identity: AuthIdentity, code: string, token: string): Promise<void> {
    const bindingUnit = this.bindingUnit
    if (bindingUnit === undefined) return Promise.reject(new HttpError('NOT_FOUND', 404))
    const pending = this.bindingTail.then(async () => {
      if (this.stopped || this.bindingFailed) throw new HttpError('AUTH_UNAVAILABLE', 503)
      if (!this.core.authorizeSession(identity.session.id, 'system.self.access')) throw new AuthError('FORBIDDEN', 403)
      if (this.binding !== undefined) throw new HttpError('HOST_ALREADY_BOUND', 409)
      const secret = await this.ctx.credentials.resolve(credentialRef(this.config.claimCodeRef))
      if (secret === undefined || secret.value.length < 32 || code.length > 512) throw new HttpError('INVALID_CLAIM_CODE', 403)
      const digest = (value: string): Buffer => createHash('sha256').update(value).digest()
      if (!timingSafeEqual(digest(secret.value), digest(code))) throw new HttpError('INVALID_CLAIM_CODE', 403)
      if (this.core.resolveSession(token)?.session.id !== identity.session.id) throw new AuthError('UNAUTHENTICATED', 401)
      const binding = { userId: identity.user.id, boundAt: Date.now() }
      try { await bindingUnit.setGlobal(binding) }
      catch { this.bindingFailed = true; throw new HttpError('AUTH_UNAVAILABLE', 503) }
      this.binding = binding
    })
    this.bindingTail = pending.catch(() => undefined)
    return pending
  }

  /** Stop admission before releasing all per-session Peers and opened units. */
  async close(): Promise<void> {
    this.stopped = true
    for (const streams of this.identityStreams.values()) for (const stream of streams) stream.close()
    for (const id of this.peers.keys()) this.revokePeer(id)
    await Promise.allSettled([this.drainRevocations(), this.bindingTail])
    await this.core.close()
    await this.bindingUnit?.close()
  }
}

/** Credentials, Connection and durable storage must be ready before this provider mounts. */
export const inject = ['connection', 'webServer', 'storage', 'credentials']

/** Initialize the first operator of a new gateway account registry. */
async function bootstrapGateway(core: AuthCore): Promise<void> {
  const username = process.env.DSH_AUTH_BOOTSTRAP_USERNAME
  const password = process.env.DSH_AUTH_BOOTSTRAP_PASSWORD
  const initialized = core.listAccounts({ pageSize: 1 }).counts.all > 0
  if (initialized && username === undefined && password === undefined) return
  if (!username?.trim() || !password?.trim()) {
    throw new Error('Set both DSH_AUTH_BOOTSTRAP_USERNAME and DSH_AUTH_BOOTSTRAP_PASSWORD to initialize the account registry')
  }
  if (!initialized) await core.bootstrapAdministrator({ username, password })
}

/** Mount the account service and its public endpoints. */
export async function apply(ctx: Context, config: AuthConfig): Promise<void> {
  const proxySecret = config.admission === 'native' ? process.env.DSH_AUTH_PROXY_SECRET?.trim() || undefined : undefined
  if (proxySecret !== undefined && !/^[a-zA-Z0-9_-]{32,256}$/.test(proxySecret)) {
    throw new Error('DSH_AUTH_PROXY_SECRET must contain 32 to 256 URL-safe characters')
  }
  if (config.admission !== 'native') authOrigin(config.publicOrigin)
  credentialRef(config.claimCodeRef)
  if (['local', 'json'].includes(config.backend)) throw new Error('Configure a durable DSH_AUTH_BACKEND for gateway authentication')
  const enterprise = config.admission === 'native' || process.env.DSH_ENTERPRISE_WEB === '1'
  const username = process.env.DSH_AUTH_BOOTSTRAP_USERNAME
  const password = process.env.DSH_AUTH_BOOTSTRAP_PASSWORD
  const deploymentAdministratorId = process.env.DSH_AUTH_DEPLOYMENT_ADMIN_ID
  if (config.admission === 'native' && !deploymentAdministratorId?.trim()) {
    throw new Error('Set DSH_AUTH_DEPLOYMENT_ADMIN_ID to the stable deployment administrator UUID')
  }
  if (enterprise && (!username?.trim() || !password?.trim())) {
    throw new Error('Set both DSH_AUTH_BOOTSTRAP_USERNAME and DSH_AUTH_BOOTSTRAP_PASSWORD to configure the deployment administrator')
  }
  await ctx.inject([storageBackendServiceKey(config.backend)], async active => {
    const facet = active.storage.backend.get(config.backend).kv
    if (facet === undefined) throw new Error('Authentication requires a durable KV backend')
    const unit = await facet.open({ name: 'dsh_auth', version: 1, tables: ['users', 'sessions'], hasGlobal: false })
    const audit = await facet.open({ name: 'dsh_auth_audit', version: 1, tables: ['events'], hasGlobal: false }).catch(async error => { await unit.close(); throw error })
    active.effect(() => () => audit.close(), 'authentication: public account management audit')
    let service: UserAuthentication | undefined
    let core: AuthCore
    try { core = await AuthCore.open(unit, { ...config,
      ...(enterprise ? { deploymentAdministrator: { username: username!, password: password!, id: deploymentAdministratorId } } : {}),
      onSessionRevoked: id => service?.revokePeer(id),
      onAccountChanged: async change => {
        try { active.emit('platform/account-lifecycle-changed') }
        catch { active.logger.warn('Account lifecycle observer could not refresh') }
        try { await publishAccountChange(change, audit, value => active.parallel('user-auth/account-changed', value)) }
        catch (error) {
          if (change.reason === 'delete') active.logger.warn('Committed account deletion notification could not be delivered')
          throw error
        }
      },
    }) }
    catch (error) { await unit.close(); throw error }
    try { if (!enterprise) await bootstrapGateway(core) }
    catch (error) { await core.close(); throw error }
    let bindingUnit: KvUnit | undefined
    try {
      if (config.admission !== 'native') bindingUnit = await facet.open({ name: 'dsh_auth_binding', version: 1, tables: [], hasGlobal: true })
    }
    catch (error) { await core.close(); throw error }
    service = new UserAuthentication(active, core, bindingUnit, config, proxySecret)
    active.effect(() => () => service!.close(), 'authentication: durable units and admitted Peers')
    await service.initialize()
    const lifecycle: AccountLifecycleV1 = {
      version: 1,
      state: accountId => core.accountLifecycleState(accountId),
      deletions: () => core.accountDeletions(),
    }
    active.provide(accountLifecycleKey, Object.freeze(lifecycle))
    const auth = service
    if (config.admission !== 'native') mountIdentityControl(active, auth, config)
    const sweep = setInterval(() => auth.sweep(), config.expirySweepMs)
    sweep.unref()
    active.effect(() => () => clearInterval(sweep), 'authentication: session expiration')
    const assets = new Map<string, { type: string; body: Buffer }>()
    for (const [path, file, type] of [
      ['/auth/login', '../public/login.html', 'text/html; charset=utf-8'],
      ['/auth/account', '../public/login.html', 'text/html; charset=utf-8'],
      ['/auth/auth.js', '../public/auth.js', 'text/javascript; charset=utf-8'],
      ['/auth/account-interactions.js', '../public/account-interactions.js', 'text/javascript; charset=utf-8'],
      ['/auth/auth.css', './auth.css', 'text/css; charset=utf-8'],
      ['/auth/appearance.css', '../public/appearance.css', 'text/css; charset=utf-8'],
    ]) assets.set(path!, { type: type!, body: await readFile(new URL(file!, import.meta.url)) })
    for (const file of ['renderer.js', 'code-fill.js', 'artwork.js', 'atlas.webp']) {
      assets.set('/auth/whale/' + file, { type: file.endsWith('.webp') ? 'image/webp' : 'text/javascript; charset=utf-8', body: await readFile(new URL('./auth-whale/' + file, import.meta.url)) })
    }
    const handler = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
      try {
        const origin = auth.webOrigin(request)
        if (origin === undefined) throw new HttpError('FORBIDDEN', 403)
        const cookieName = cookieNameForOrigin(origin)
        const mutation = request.method === 'POST'
        const path = new URL(request.url ?? '/', origin).pathname
        if (path === '/auth/profile/v1' || path.startsWith('/auth/profile/v1/')) {
          await auth.handleProfile(request, response, { origin: origin.origin, cookieName, resolve: () => auth.resolveRequest(request) })
          return
        }
        assertOrigin(request, origin, mutation, path === '/auth/account' || request.url === '/auth/login')
        if (config.admission === 'native' && path === '/auth/account' && (request.method === 'GET' || request.method === 'HEAD')) {
          response.writeHead(303, {
            location: auth.resolveRequest(request) === undefined ? '/auth/login' : '/',
            'cache-control': 'no-store',
          }).end()
          return
        }
        const asset = assets.get(path)
        if (asset !== undefined && (request.method === 'GET' || request.method === 'HEAD')) {
          const body = accountAsset(active, path, asset.body)
          response.writeHead(200, {
            'content-type': asset.type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
            'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
            'referrer-policy': 'no-referrer',
          })
          response.end(request.method === 'HEAD' ? undefined : body)
          return
        }
        const token = sessionCookie(request, cookieName)
        const identity = token === undefined ? undefined : core.resolveSession(token)
        if (path.startsWith('/auth/manage/v1/')) {
          if (!identity) throw new AuthError('UNAUTHENTICATED', 401)
          await auth.handleManagement(request, response, identity); return
        }
        if (path === '/auth/state/v1/watch' && request.method === 'GET') {
          if (!identity) throw new AuthError('UNAUTHENTICATED', 401)
          auth.watchIdentity(response, identity, 'feature.settings')
          return
        }
        if (path === '/auth/state/v1/me' && request.method === 'GET') {
          if (!identity) throw new AuthError('UNAUTHENTICATED', 401)
          const approved = core.authorizeSession(identity.session.id, 'system.self.access')
          if (!approved) throw new AuthError('FORBIDDEN', 403)
          json(response, 200, { state: stateOf(approved.authorization), grants: approved.authorization.features ?? [] })
          return
        }
        if (path === '/auth/features/v1/me' && request.method === 'GET') {
          if (!identity) throw new AuthError('UNAUTHENTICATED', 401)
          const approved = core.authorizeSession(identity.session.id, 'system.self.access')
          if (!approved) throw new AuthError('FORBIDDEN', 403)
          const catalog = auth.getFeatureCatalog()
          json(response, 200, { access: {
            catalog: catalog.map(({ id, name, tabs, ownerPackage, administratorOnly }) => ({ id, name, tabs, ownerPackage, administratorOnly })),
            grants: approved.authorization.features ?? [], administrator: approved.authorization.role === 'admin',
            state: stateOf(approved.authorization),
          } })
          return
        }
        if (path === '/auth/me' && request.method === 'GET') {
          if (identity === undefined) throw new AuthError('UNAUTHENTICATED', 401)
          json(response, 200, await auth.status(identity)); return
        }
        if (!['/auth/register', '/auth/login', '/auth/logout', '/auth/password', '/auth/claim'].includes(path)) throw new HttpError('NOT_FOUND', 404)
        if (!mutation) throw new HttpError('METHOD_NOT_ALLOWED', 405)
        await auth.withMutation(request, async () => {
          const body = await readJson(request, config)
          if (path === '/auth/register') {
            if (!config.registrationEnabled) throw new HttpError('REGISTRATION_DISABLED', 403)
            const values = fields(body, ['username', 'password', 'displayName'])
            const approval = config.registrationApproval === 'auto' ? 'approved' : 'pending'
            const user = await core.register({ username: values.username!, password: values.password!, displayName: values.displayName! }, approval)
            json(response, 201, { user, approval }); return
          }
          if (path === '/auth/login') {
            const values = fields(body, ['username', 'password'])
            const input = { username: values.username!, password: values.password! }
            const result = await core.login(input)
            // Rotate an existing browser credential instead of retaining an old login session.
            if (token !== undefined) await core.logout(token)
            json(response, 200, await auth.status(result), { 'set-cookie': cookieValue(cookieName, result.token, Math.floor(config.sessionMaxAgeMs / 1000), origin.protocol === 'https:') }); return
          }
          if (identity === undefined || token === undefined) throw new AuthError('UNAUTHENTICATED', 401)
          if (path === '/auth/claim') {
            const values = fields(body, ['code'])
            await auth.claim(identity, values.code!, token)
            json(response, 200, await auth.status(identity)); return
          }
          if (path === '/auth/password') {
            const values = fields(body, ['currentPassword', 'newPassword'])
            await core.changePassword(token, { currentPassword: values.currentPassword!, newPassword: values.newPassword! })
            await auth.drainRevocations()
          } else { fields(body, []); await core.logout(token) }
          json(response, 200, { ok: true }, { 'set-cookie': cookieValue(cookieName, '', 0, origin.protocol === 'https:') })
        })
      } catch (error) {
        if (response.destroyed || response.headersSent) return
        const known = error instanceof AuthError || error instanceof HttpError
        json(response, known ? error.status : 503, { error: { code: known ? error.code : 'AUTH_UNAVAILABLE', message: known ? error.code : 'Authentication unavailable' } })
      }
    }
    auth.registerAuthHandler(handler)
    active.effect(() => active.webServer.register({ kind: 'prefix', path: '/auth', auth: 'anonymous', handler }), 'authentication: public account endpoints')
  })
}
