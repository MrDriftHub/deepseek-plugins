import type { Context } from '@deepseek-ai/cordis'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { AuthError, type AuthProfileBinding, type AuthIdentity } from '../../contracts/identity.js'
import type { AuthConfig } from '../config/runtime.js'
import { HttpError, assertOrigin, cookieValue, fields, json, readJson } from '../http/request.js'
import { recordAuth, recordAuthFailure } from '../events/audit.js'
import type { UserAuthentication } from '../services/authentication.js'

export async function profile(ctx: Context, auth: UserAuthentication, config: AuthConfig,
  request: IncomingMessage, response: ServerResponse, binding: AuthProfileBinding, available: () => boolean) {
  let actorId: string | undefined
  let actorName: string | undefined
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
      if (!available()) throw new AuthError('AUTH_UNAVAILABLE', 503)
      const proven = binding.resolve()
      if (!proven) return undefined
      const current = auth.core.getSession(proven.session.id)
      if (!current) return undefined
      if (current.user.id !== proven.user.id || current.authorization.version !== proven.authorization.version) throw new AuthError('UNAUTHENTICATED', 401)
      if (!current.authorization.capabilities.includes('system.self.access')) throw new AuthError('FORBIDDEN', 403)
      actorId = current.user.id
      actorName = current.user.username
      const desktop = ctx.get('desktopAuth')
      if (!desktop && !auth.core.isDesktopBrowserSession(current.session.id)) return current
      const bound = desktop?.resolveBrowserIdentity(current)
      if (!bound) throw new AuthError('UNAUTHENTICATED', 401)
      return bound
    }
    if (read) {
      const identity = resolve()
      if (!identity) throw new AuthError('UNAUTHENTICATED', 401)
      const { username, displayName } = identity.user
      json(response, 200, { username, displayName, role: identity.authorization.role,
        ...(auth.core.getDeploymentAdministrator()?.id === identity.user.id ? { passwordManagedByDeployment: true } : {}) })
      return
    }
    if (password && !resolve()) throw new AuthError('UNAUTHENTICATED', 401)

    await auth.withMutation(request, async () => {
      const body = await readJson(request, config)
      if (password) {
        const values = fields(body, ['currentPassword', 'newPassword'])
        await auth.core.changePasswordForSession(resolve, { currentPassword: values.currentPassword!, newPassword: values.newPassword! })
        await auth.drainRevocations()
      } else {
        fields(body, [])
        await auth.core.logoutForSession(resolve)
      }
      const loginUrl = config.admission === 'native' ? '/auth/login' : new URL('/auth/login', config.publicOrigin).href
      json(response, 200, { ok: true, loginUrl }, { 'set-cookie': cookieValue(binding.cookieName, '', 0, origin.protocol === 'https:') })
      recordAuth(ctx, password ? 'password' : 'logout', 'success', actorId, { req: request, actorName, status: 200 })
    })
  } catch (error) {
    const known = error instanceof AuthError || error instanceof HttpError
    if (request.method === 'POST') {
      const action = request.url === '/auth/profile/v1/logout' ? 'logout'
        : request.url === '/auth/profile/v1/password' ? 'password' : 'request'
      recordAuthFailure(ctx, action, error, actorId, { req: request, actorName })
    }
    if (response.destroyed || response.headersSent) return
    json(response, known ? error.status : 503, { error: { code: known ? error.code : 'AUTH_UNAVAILABLE' } })
  }
}
