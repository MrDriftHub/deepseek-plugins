import { type Context } from '@deepseek-ai/cordis'
import { readFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { AuthError } from '../services/account-store.js'
import { type AuthConfig } from '../config/runtime.js'
import { HttpError, assertOrigin, cookieNameForOrigin, cookieValue, fields, json, readJson, sessionCookie } from '../http/request.js'
import type { AuthAuthorization, AuthState } from '../../contracts/identity.js'
import { attemptedAccount, recordAuth, recordAuthFailure } from '../events/audit.js'
import { accountAsset } from '../slots/appearance.js'

import type { UserAuthentication } from '../services/authentication.js'
import { login } from './login.js'
import { register } from './register.js'
import { changePassword } from './password.js'

/** The published account state. */
function stateOf(authorization: AuthAuthorization): AuthState {
  const { role, approval, enabled, version, capabilities } = authorization
  return { role, approval, enabled, version, capabilities }
}

export async function mountRoutes(active: Context, auth: UserAuthentication, config: AuthConfig) {
  const core = auth.core
  const assets = new Map<string, { type: string; body: Buffer }>()
  for (const [path, file, type] of [
    ['/auth/login', '../../../public/login.html', 'text/html; charset=utf-8'],
    ['/auth/account', '../../../public/login.html', 'text/html; charset=utf-8'],
    ['/auth/auth.js', '../../auth.js', 'text/javascript; charset=utf-8'],
    ['/auth/auth.css', '../../auth.css', 'text/css; charset=utf-8'],
    ['/auth/appearance.css', '../../../public/appearance.css', 'text/css; charset=utf-8'],
  ]) assets.set(path!, { type: type!, body: await readFile(new URL(file!, import.meta.url)) })
  for (const file of ['renderer.js', 'code-fill.js', 'artwork.js', 'atlas.webp']) {
    assets.set('/auth/whale/' + file, { type: file.endsWith('.webp') ? 'image/webp' : 'text/javascript; charset=utf-8', body: await readFile(new URL('../../auth-whale/' + file, import.meta.url)) })
  }
  const handler = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    let actorId: string | undefined
    let actorName: string | undefined
    let targetName: string | undefined
    let action = 'request'
    try {
      const origin = auth.webOrigin(request)
      if (origin === undefined) throw new HttpError('FORBIDDEN', 403)
      const cookieName = cookieNameForOrigin(origin)
      const mutation = request.method === 'POST'
      const url = new URL(request.url ?? '/', origin)
      const path = url.pathname
      const provider = /^\/auth\/login\/([a-z][a-z0-9-]{0,62})$/.exec(path)?.[1]
      if (path === '/auth/login' || provider) action = 'login'
      else if (path === '/auth/logout') action = 'logout'
      else if (path === '/auth/register') action = 'register'
      else if (path === '/auth/claim') action = 'claim'
      else if (path === '/auth/manage/v1/reset-password') action = 'account.reset-credential'
      else if (path === '/auth/password') action = 'password'
      else if (path.startsWith('/auth/manage/v1/')) action = 'account.manage'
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
      if (action !== 'login' && action !== 'register') {
        actorId = identity?.user.id
        actorName = identity?.user.username
      }
      if (path.startsWith('/auth/manage/v1/')) {
        if (!identity) throw new AuthError('UNAUTHENTICATED', 401)
        await auth.handleManagement(request, response, identity); return
      }
      if (path === '/auth/state/v1/watch' && request.method === 'GET') {
        if (!identity) throw new AuthError('UNAUTHENTICATED', 401)
        auth.watchIdentity(response, identity, 'system.self.settings')
        return
      }
      if (path === '/auth/state/v1/me' && request.method === 'GET') {
        if (!identity) throw new AuthError('UNAUTHENTICATED', 401)
        const approved = core.authorizeSession(identity.session.id, 'system.self.access')
        if (!approved) throw new AuthError('FORBIDDEN', 403)
        json(response, 200, {
          state: stateOf(approved.authorization),
          account: { id: approved.user.id, username: approved.user.username, displayName: approved.user.displayName },
          deploymentAdministrator: approved.user.id === core.getDeploymentAdministrator()?.id,
        })
        return
      }
      if (path === '/auth/me' && request.method === 'GET') {
        if (identity === undefined) throw new AuthError('UNAUTHENTICATED', 401)
        json(response, 200, await auth.status(identity)); return
      }
      if (!provider && !['/auth/register', '/auth/login', '/auth/logout', '/auth/password', '/auth/claim'].includes(path)) throw new HttpError('NOT_FOUND', 404)
      if (!mutation) throw new HttpError('METHOD_NOT_ALLOWED', 405)
      await auth.withMutation(request, async () => {
        const body = await readJson(request, config)
        if ((action === 'login' || action === 'register') && !provider) targetName = attemptedAccount(body)
        if (path === '/auth/register') {
          const user = await register(active, config, core, response, body)
          recordAuth(active, action, 'success', actorId, { req: request, targetName: user.username, targetId: user.id, status: 201 })
          return
        }
        if (path === '/auth/login' || provider) {
          const result = await login(config, core, response, body, provider, url, origin)
          actorId = result.user.id
          actorName = result.user.username
          // Rotate an existing browser credential instead of retaining an old login session.
          if (token !== undefined) await core.logout(token)
          json(response, 200, await auth.status(result), { 'set-cookie': cookieValue(cookieName, result.token, Math.floor(config.sessionMaxAgeMs / 1000), origin.protocol === 'https:') })
          recordAuth(active, action, 'success', actorId, { req: request, actorName, status: 200 })
          return
        }
        if (identity === undefined || token === undefined) throw new AuthError('UNAUTHENTICATED', 401)
        if (path === '/auth/claim') {
          const values = fields(body, ['code'])
          await auth.claim(identity, values.code!, token)
          json(response, 200, await auth.status(identity))
          recordAuth(active, action, 'success', actorId, { req: request, actorName, status: 200 })
          return
        }
        if (path === '/auth/password') {
          await changePassword(auth, token, body)
        } else { fields(body, []); await core.logout(token) }
        json(response, 200, { ok: true }, { 'set-cookie': cookieValue(cookieName, '', 0, origin.protocol === 'https:') })
        recordAuth(active, action, 'success', actorId, { req: request, actorName, status: 200 })
      })
    } catch (error) {
      const known = error instanceof AuthError || error instanceof HttpError
      if (request.method === 'POST' || action === 'account.manage') {
        recordAuthFailure(active, action, error, actorId, { req: request, actorName, targetName })
      }
      if (response.destroyed || response.headersSent) return
      json(response, known ? error.status : 503, { error: { code: known ? error.code : 'AUTH_UNAVAILABLE', message: known ? error.code : 'Authentication unavailable' } })
    }
  }
  auth.registerAuthHandler(handler)
  // The account WebServer consumes the policy before dispatch to the RC handler.
  const route = { kind: 'prefix', path: '/auth', auth: 'anonymous', handler } as const
  active.effect(() => active.webServer.register(route), 'authentication: public account endpoints')
}
