/** Identity operations available exclusively on the launcher's inherited private IPC. */
import type { Context } from '@deepseek-ai/cordis'
import type { IncomingMessage } from 'node:http'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type { AuthConfig } from './config.js'
import type { UserAuthentication } from './index.js'
import { AuthError, type AuthCapability } from './types.js'
import { HttpError } from './http.js'

const object = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const uuid = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)
const fail = (): never => { throw new AuthError('INVALID_REQUEST', 400) }
function text(value: unknown, maximum: number): string {
  if (typeof value !== 'string' || value.length > maximum || /[\0\r\n]/.test(value)) return fail()
  return value
}

/** Rebuild only admitted HTTP metadata; an IPC caller never chooses an authenticated user id. */
function request(value: unknown): IncomingMessage {
  if (!object(value) || !object(value.headers)) return fail()
  const method = text(value.method, 12), url = text(value.url, 4096)
  if (!['GET', 'HEAD', 'POST'].includes(method) || !url.startsWith('/') || url.startsWith('//') || /[\\\0]/.test(url)) return fail()
  const headers: Record<string, string> = {}, rawHeaders: string[] = []
  for (const [name, input] of Object.entries(value.headers)) {
    if (!['host', 'origin', 'cookie', 'authorization', 'sec-fetch-site'].includes(name)) return fail()
    const contents = text(input, name === 'cookie' ? 16384 : 4096)
    headers[name] = contents; rawHeaders.push(name, contents)
  }
  if (!headers.host) return fail()
  return { method, url, headers, rawHeaders } as IncomingMessage
}

/** No HTTP route exists for bootstrap, token exchange or supervisor identity requests. */
export function mountIdentityControl(ctx: Context, auth: UserAuthentication, config: AuthConfig): void {
  if (process.env.DSH_SYSTEM_CHILD !== '1' || !process.connected || !process.send) return
  let inflight = 0, closed = false
  const listener = (message: unknown): void => {
    if (!object(message) || message.type !== 'dsh-auth-control' || !uuid(message.requestId) || closed) return
    const requestId = message.requestId
    void (async () => {
      try {
        if (++inflight > config.maxConcurrentRequests) throw new AuthError('AUTH_UNAVAILABLE', 503)
        if (Object.keys(message).some(key => !['type', 'requestId', 'action', 'payload'].includes(key)) || !object(message.payload)) return fail()
        const payload = message.payload
        let value: unknown
        if (message.action === 'identity' || message.action === 'fence') {
          if (Object.keys(payload).some(key => !['request', 'capability'].includes(key))) return fail()
          if (!['platform.settings.read', 'platform.settings.write', 'feature.settings', 'feature.skills', 'system.self.access'].includes(String(payload.capability))) return fail()
          if (message.action === 'fence' && payload.capability !== 'platform.settings.write') return fail()
          const identity = auth.resolveManagementRequest(request(payload.request))
          if (!identity) throw new AuthError('UNAUTHENTICATED', 401)
          const current = auth.authorizeSession(identity.session.id, payload.capability as AuthCapability)
          if (!current || current.user.id !== identity.user.id) throw new AuthError('FORBIDDEN', 403)
          value = message.action === 'fence'
            ? await auth.core.fenceAuthority(current.session.id, current.authorization.version)
            : current
        } else if (message.action === 'unfence') {
          if (Object.keys(payload).length !== 0) return fail()
          await auth.core.unfenceAuthority(); value = { ok: true }
        } else if (message.action === 'deployment-administrator') {
          if (process.env.DSH_ENTERPRISE_WEB !== '1' || Object.keys(payload).length !== 0) return fail()
          const administrator = auth.core.getDeploymentAdministrator()
          if (!administrator) throw new HttpError('BUSINESS_ADMINISTRATOR_UNAVAILABLE', 503)
          value = { id: administrator.id }
        } else if (message.action === 'bootstrap') {
          if (Object.keys(payload).some(key => key !== 'subjectId') || !uuid(payload.subjectId)) return fail()
          const username = await ctx.credentials.resolve(credentialRef(config.bootstrapUsernameRef ?? 'DSH_AUTH_BOOTSTRAP_USERNAME'))
          const password = await ctx.credentials.resolve(credentialRef(config.bootstrapPasswordRef ?? 'DSH_AUTH_BOOTSTRAP_PASSWORD'))
          if (!username?.value || !password?.value) throw new AuthError('AUTH_UNAVAILABLE', 503)
          await auth.core.bootstrapAdministrator({ username: username.value, password: password.value }, payload.subjectId)
          value = await auth.core.login({ username: username.value, password: password.value })
        } else if (message.action === 'login') {
          if (Object.keys(payload).some(key => !['username', 'password'].includes(key))) return fail()
          const login = await auth.core.login({ username: text(payload.username, 128), password: text(payload.password, 1024) })
          if (!auth.authorizeSession(login.session.id, 'platform.settings.read')) { await auth.core.logout(login.token); throw new AuthError('FORBIDDEN', 403) }
          value = login
        } else if (message.action === 'logout') {
          if ('request' in payload) {
            if (Object.keys(payload).some(key => !['request', 'capability'].includes(key)) || payload.capability !== 'platform.settings.write') return fail()
            const identity = auth.resolveManagementRequest(request(payload.request))
            if (!identity || !auth.authorizeSession(identity.session.id, 'platform.settings.write')) throw new AuthError('FORBIDDEN', 403)
            await auth.core.revokeSession(identity.session.id)
          } else {
            if (Object.keys(payload).some(key => key !== 'token')) return fail()
            await auth.core.logout(text(payload.token, 43))
          }
          await auth.drainRevocations(); value = { ok: true }
        } else return fail()
        if (!closed && process.connected) process.send?.({ type: 'dsh-auth-control/result', requestId, ok: true, value })
      } catch (error) {
        const code = error instanceof AuthError || error instanceof HttpError ? error.code : 'AUTH_UNAVAILABLE'
        if (!closed && process.connected) process.send?.({ type: 'dsh-auth-control/result', requestId, ok: false, code })
      } finally { inflight-- }
    })()
  }
  ctx.effect(() => { process.on('message', listener); return () => { closed = true; process.off('message', listener) } }, 'authentication: private supervisor identity channel')
}
