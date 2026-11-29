import { Service, type Context } from '@deepseek-ai/cordis'
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { KvUnit } from '@deepseek-ai/dsh-storage'
import type { AuthCore } from './core.js'
import type { AuthConfig } from './config.js'
import type { AuthIdentity, AuthLogin } from './types.js'
import { fields, header, HttpError, json, readJson, AuthRateLimiter } from './http.js'

export interface DesktopIdentity extends AuthIdentity { deviceId: string }
interface Device { deviceId: string; sessionId: string; browserSessionIds?: string[] }
interface Pending {
  id: string; deviceId: string; name: string; challenge: string; code: string; expiresAt: number
  polledAt: number; login?: AuthLogin; approving: boolean
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const TOKEN = /^[A-Za-z0-9_-]{43}$/
const hash = (value: string): string => createHash('sha256').update(value).digest('hex')

declare module '@deepseek-ai/cordis' { interface Context { desktopAuth: DesktopAuthentication } }

/** Device approval is a separate authority from browser cookies and never exports platform credentials. */
export class DesktopAuthentication extends Service {
  private readonly devices = new Map<string, Device>()
  private readonly pending = new Map<string, Pending>()
  private readonly limiter: AuthRateLimiter
  private closed = false
  private running = 0
  private revocations: Promise<void> = Promise.resolve()
  private exchangeTail: Promise<void> = Promise.resolve()
  constructor(ctx: Context, private readonly unit: KvUnit, private readonly core: AuthCore, private readonly config: AuthConfig) {
    super(ctx, 'desktopAuth'); this.limiter = new AuthRateLimiter(config)
    ctx.on('user-auth/session-revoked', sessionId => { this.queueRevocation(sessionId) })
  }
  async initialize(): Promise<void> {
    const snapshot = await this.unit.loadAll()
    for (const [key, value] of Object.entries(snapshot.tables.devices ?? {})) {
      if (!/^[a-f0-9]{64}$/.test(key) || typeof value !== 'object' || value === null
        || !('deviceId' in value) || typeof value.deviceId !== 'string' || !UUID.test(value.deviceId)
        || !('sessionId' in value) || typeof value.sessionId !== 'string' || !UUID.test(value.sessionId)) throw new Error('Malformed device grant')
      const browsers = 'browserSessionIds' in value ? value.browserSessionIds : []
      if (!Array.isArray(browsers) || browsers.some(id => typeof id !== 'string' || !UUID.test(id)) || browsers.length > 4) throw new Error('Malformed browser grant association')
      const grant = { deviceId: value.deviceId, sessionId: value.sessionId, browserSessionIds: browsers as string[] }
      if (this.authority(grant)) {
        for (const id of grant.browserSessionIds) await this.core.markDesktopBrowserSession(id)
        this.devices.set(key, grant)
      }
      else { await this.unit.deleteRecord('devices', key); await this.core.revokeSession(grant.sessionId); for (const id of browsers) await this.core.revokeSession(id) }
    }
  }
  /** Resolve a native grant, rechecking central revocation on every call. */
  resolve(request: IncomingMessage): DesktopIdentity | undefined {
    if (this.closed || request.rawHeaders.filter((_, i) => i % 2 === 0 && request.rawHeaders[i]!.toLowerCase() === 'authorization').length !== 1) return undefined
    const authorization = header(request, 'authorization')
    if (!authorization?.startsWith('Bearer ')) return undefined
    const token = authorization.slice(7)
    if (!TOKEN.test(token)) return undefined
    const device = this.devices.get(hash(token)), credential = this.core.resolveSession(token)
    const identity = device && this.authority(device)
    return device && credential?.session.id === device.sessionId && identity ? { ...identity, deviceId: device.deviceId } : undefined
  }
  /** Resolve the execution origin of a browser session already proven by the personal gateway. */
  resolveBrowserIdentity(identity: AuthIdentity): AuthIdentity | undefined {
    const current = this.core.authorizeSession(identity.session.id, 'system.self.access')
    if (!current || current.user.id !== identity.user.id || current.authorization.version !== identity.authorization.version) return undefined
    let device: Device | undefined
    for (const grant of this.devices.values()) if (grant.browserSessionIds?.includes(current.session.id)) {
      if (device) return undefined
      device = grant
    }
    if (!device) return this.core.isDesktopBrowserSession(current.session.id) ? undefined : current
    const parent = !this.closed && this.authority(device)
    if (!parent || parent.user.id !== current.user.id || parent.authorization.version !== current.authorization.version) return undefined
    return { ...current, desktop: { deviceId: device.deviceId, deviceSessionId: parent.session.id,
      expiresAt: Math.min(parent.session.expiresAt, current.session.expiresAt) } }
  }
  /** Device and linked browser grants must retain current business authority. */
  private authority(grant: Device): AuthIdentity | undefined {
    const identity = this.core.authorizeSession(grant.sessionId, 'system.self.access')
    return identity && (grant.browserSessionIds ?? []).every(id => this.core.authorizeSession(id, 'system.self.access')?.user.id === identity.user.id) ? identity : undefined
  }
  private requireAuthority(identity: AuthIdentity | undefined): AuthIdentity {
    if (!identity) throw new HttpError('UNAUTHENTICATED', 401)
    const current = this.core.authorizeSession(identity.session.id, 'system.self.access')
    if (!current) {
      if (this.core.getSession(identity.session.id)) throw new HttpError('FORBIDDEN', 403)
      throw new HttpError('UNAUTHENTICATED', 401)
    }
    return current
  }
  private queueRevocation(sessionId: string): void {
    if (this.closed) return
    this.revocations = this.revocations.then(async () => { for (const [key, grant] of this.devices) if (grant.sessionId === sessionId || grant.browserSessionIds?.includes(sessionId)) await this.revokeGrant(key) }).catch(() => { this.closed = true })
  }
  private async revokeGrant(key: string): Promise<void> {
    const grant = this.devices.get(key)
    if (!grant) return
    this.devices.delete(key)
    try { await this.unit.deleteRecord('devices', key) }
    finally { await this.core.revokeSession(grant.sessionId); for (const id of grant.browserSessionIds ?? []) await this.core.revokeSession(id) }
  }
  async handle(request: IncomingMessage, response: ServerResponse, identity: AuthIdentity | undefined): Promise<boolean> {
    if (!(request.url ?? '').startsWith('/auth/desktop/')) return false
    if (this.running >= this.config.maxConcurrentRequests) throw new HttpError('RATE_LIMITED', 429)
    this.running++
    try { return await this.handleInner(request, response, identity) } finally { this.running-- }
  }
  private async handleInner(request: IncomingMessage, response: ServerResponse, identity: AuthIdentity | undefined): Promise<boolean> {
    const url = new URL(request.url ?? '/', this.config.publicOrigin), path = url.pathname
    if (!path.startsWith('/auth/desktop/')) return false
    if (this.closed) throw new HttpError('AUTH_UNAVAILABLE', 503)
    for (const [id, pending] of this.pending) if (pending.expiresAt <= Date.now() && !pending.approving) {
      this.pending.delete(id); if (pending.login) await this.core.logout(pending.login.token)
    }
    if (path === '/auth/desktop/me' && request.method === 'GET') {
      const native = this.resolve(request)
      if (!native) throw new HttpError('UNAUTHENTICATED', 401)
      json(response, 200, native); return true
    }
    if (path === '/auth/desktop/approval' && request.method === 'GET') {
      this.requireAuthority(identity)
      const pending = this.pending.get(url.searchParams.get('requestId') ?? '')
      if (!pending) throw new HttpError('DEVICE_REQUEST_EXPIRED', 410)
      json(response, 200, { deviceName: pending.name, code: pending.code, approved: !!pending.login }); return true
    }
    if (request.method !== 'POST') throw new HttpError('METHOD_NOT_ALLOWED', 405)
    const body = await readJson(request, this.config)
    if (path === '/auth/desktop/browser-session') {
      fields(body, [])
      const native = this.resolve(request)
      if (!native) throw new HttpError('UNAUTHENTICATED', 401)
      const key = hash(header(request, 'authorization')!.slice(7))
      const result = this.exchangeTail.then(async () => {
        const grant = this.devices.get(key)
        if (!grant || grant.sessionId !== native.session.id || !this.authority(grant)) throw new HttpError('UNAUTHENTICATED', 401)
        // Rotate the linked browser credential without persisting its plaintext token.
        const old = grant.browserSessionIds ?? []
        const detached = { ...grant, browserSessionIds: [] }
        await this.unit.putRecord('devices', key, detached)
        if (this.closed || !this.core.authorizeSession(native.session.id, 'system.self.access') || this.devices.get(key) !== grant) {
          await this.revokeGrant(key); await this.unit.deleteRecord('devices', key)
          throw new HttpError('UNAUTHENTICATED', 401)
        }
        this.devices.set(key, detached)
        for (const id of old) await this.core.revokeSession(id)
        const login = await this.core.issueSession(native.user.id, native.session.id, { desktopBrowser: true })
        if (!this.core.authorizeSession(native.session.id, 'system.self.access') || !this.core.authorizeSession(login.session.id, 'system.self.access')) { await this.core.logout(login.token); throw new HttpError('UNAUTHENTICATED', 401) }
        const next = { ...grant, browserSessionIds: [login.session.id] }
        try { await this.unit.putRecord('devices', key, next) }
        catch (error) { await this.core.logout(login.token); throw error }
        // Revocation can finish while the durable association write is pending.
        // Publish the cookie only while the same parent grant is still owned.
        if (this.closed || !this.core.authorizeSession(native.session.id, 'system.self.access') || !this.core.authorizeSession(login.session.id, 'system.self.access') || this.devices.get(key) !== detached) {
          await this.core.logout(login.token)
          if (this.devices.get(key) === detached) this.devices.delete(key)
          await this.unit.deleteRecord('devices', key)
          throw new HttpError('UNAUTHENTICATED', 401)
        }
        this.devices.set(key, next)
        return { cookie: { name: this.config.publicOrigin.startsWith('https:') ? '__Host-dsh_auth' : 'dsh_auth_dev', value: login.token, path: '/', expiresAt: login.session.expiresAt, secure: this.config.publicOrigin.startsWith('https:'), httpOnly: true, sameSite: 'lax' } }
      })
      this.exchangeTail = result.then(() => {}, () => {})
      json(response, 200, await result); return true
    }
    if (path === '/auth/desktop/request') {
      this.limiter.take(request.socket.remoteAddress ?? 'unknown')
      const v = fields(body, ['deviceId', 'deviceName', 'codeChallenge'])
      if (!UUID.test(v.deviceId!) || !TOKEN.test(v.codeChallenge!) || !v.deviceName!.trim() || v.deviceName!.length > 100 || /[\p{Cc}\p{Cf}]/u.test(v.deviceName!)) throw new HttpError('INVALID_REQUEST', 400)
      if (this.pending.size >= 128) throw new HttpError('RATE_LIMITED', 429)
      const id = randomUUID(), code = randomBytes(4).toString('hex').toUpperCase()
      const pending: Pending = { id, deviceId: v.deviceId!, name: v.deviceName!, challenge: v.codeChallenge!, code, expiresAt: Date.now() + 300000, polledAt: 0, approving: false }
      this.pending.set(id, pending)
      json(response, 200, { requestId: id, code, verificationUrl: this.config.publicOrigin + '/auth/login?desktop=' + id, expiresAt: pending.expiresAt, pollIntervalMs: 2000 }); return true
    }
    if (path === '/auth/desktop/logout') {
      fields(body, [])
      if (!this.resolve(request)) throw new HttpError('UNAUTHENTICATED', 401)
      const token = header(request, 'authorization')!.slice(7)
      await this.revokeGrant(hash(token))
      json(response, 200, { ok: true }); return true
    }
    const v = fields(body, path.endsWith('/token') ? ['requestId', 'codeVerifier'] : ['requestId'])
    const pending = this.pending.get(v.requestId!)
    if (!pending || pending.expiresAt <= Date.now()) throw new HttpError('DEVICE_REQUEST_EXPIRED', 410)
    if (path === '/auth/desktop/approve') {
      const approver = this.requireAuthority(identity)
      if (pending.login || pending.approving) throw new HttpError('DEVICE_ALREADY_APPROVED', 409)
      pending.approving = true
      try {
        const login = await this.core.issueSession(approver.user.id, approver.session.id)
        const key = hash(login.token), grant = { deviceId: pending.deviceId, sessionId: login.session.id }
        try {
          this.requireAuthority(approver)
          if (!this.authority(grant)) throw new HttpError('UNAUTHENTICATED', 401)
          await this.unit.putRecord('devices', key, grant)
          // Central account changes may commit while the device write is pending.
          this.requireAuthority(approver)
          if (this.closed || !this.authority(grant)) throw new HttpError('UNAUTHENTICATED', 401)
          for (const [existingKey, existingGrant] of this.devices) if (!this.authority(existingGrant)) {
            await this.revokeGrant(existingKey)
          }
          this.requireAuthority(approver)
          if (this.closed || !this.authority(grant)) throw new HttpError('UNAUTHENTICATED', 401)
          this.devices.set(key, grant); pending.login = login
        } catch (error) {
          this.devices.delete(key)
          await this.core.logout(login.token)
          await this.unit.deleteRecord('devices', key)
          throw error
        }
      } finally { pending.approving = false }
      json(response, 200, { ok: true }); return true
    }
    if (path !== '/auth/desktop/token') throw new HttpError('NOT_FOUND', 404)
    const verifier = v.codeVerifier!
    const challenge = createHash('sha256').update(verifier).digest('base64url')
    if (!/^[A-Za-z0-9_~-]{43,128}$/.test(verifier) || !timingSafeEqual(Buffer.from(challenge), Buffer.from(pending.challenge))) throw new HttpError('INVALID_DEVICE_PROOF', 403)
    if (Date.now() - pending.polledAt < 800) throw new HttpError('RATE_LIMITED', 429)
    pending.polledAt = Date.now()
    if (!pending.login) { json(response, 202, { pending: true }); return true }
    const device = this.devices.get(hash(pending.login.token))
    const credential = this.core.resolveSession(pending.login.token)
    if (!device || credential?.session.id !== pending.login.session.id || !this.authority(device)) throw new HttpError('UNAUTHENTICATED', 401)
    this.pending.delete(pending.id)
    json(response, 200, { ...pending.login, deviceId: pending.deviceId }); return true
  }
  async close(): Promise<void> {
    this.closed = true
    await this.exchangeTail; await this.revocations
    for (const pending of this.pending.values()) if (pending.login) await this.core.logout(pending.login.token)
    this.pending.clear(); this.devices.clear(); await this.unit.close()
  }
}

