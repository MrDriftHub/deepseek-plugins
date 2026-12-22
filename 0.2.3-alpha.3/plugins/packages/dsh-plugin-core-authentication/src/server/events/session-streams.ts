import type { ServerResponse } from 'node:http'
import type { AuthConfig } from '../config/runtime.js'
import { AuthError, type AuthIdentity } from '../../contracts/identity.js'
import { HttpError } from '../http/request.js'
import type { AuthCore } from '../services/account-store.js'

export class SessionStreams {
  private readonly identityStreams = new Map<string, Set<{ close(): void }>>()
  private identityStreamCount = 0

  constructor(private readonly core: AuthCore, private readonly config: AuthConfig) {}

  revoke(sessionId: string) {
    for (const stream of this.identityStreams.get(sessionId) ?? []) stream.close()
  }

  close() {
    for (const streams of this.identityStreams.values()) for (const stream of streams) stream.close()
  }

  /** Watch one current session. The event only prompts a new authorization read. */
  watchIdentity(response: ServerResponse, identity: AuthIdentity, capability: 'system.self.settings' | 'platform.users.read'): void {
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

}
