/** User-only account administration over the same server authority as login. */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { AuthCore } from '../services/account-store.js'
import type { AuthAccountListOptions, AuthIdentity } from '../../contracts/identity.js'
import type { AuthConfig } from '../config/runtime.js'
import { AuthError } from '../../contracts/identity.js'
import { HttpError, json, readJson } from '../http/request.js'

const ROOT = '/auth/manage/v1/'
interface AccountResetControl {
  storePassword(password: string, authorizeCommit: () => void): Promise<void>
}

function page(value: string | null, fallback: number): number {
  if (value === null) return fallback
  if (!/^[1-9][0-9]{0,6}$/.test(value)) throw new HttpError('INVALID_REQUEST', 400)
  return Number(value)
}

/** Call only after exact-origin admission and proof of the supplied session binding. */
export async function handleManagement(
  request: IncomingMessage, response: ServerResponse, identity: AuthIdentity,
  core: AuthCore, config: AuthConfig,
  reset: AccountResetControl,
): Promise<boolean> {
  const url = new URL(request.url ?? '/', config.publicOrigin)
  if (!url.pathname.startsWith(ROOT)) return false
  const current = core.authorizeSession(identity.session.id, 'platform.users.read')
  if (!current || current.user.id !== identity.user.id) throw new AuthError('FORBIDDEN', 403)
  if (request.method === 'GET' && url.pathname === ROOT + 'me') {
    json(response, 200, current); return true
  }
  if (request.method === 'GET' && url.pathname === ROOT + 'users') {
    const keys = ['search', 'state', 'role', 'page', 'pageSize']
    if ([...url.searchParams.keys()].some(key => !keys.includes(key) || url.searchParams.getAll(key).length !== 1)) throw new HttpError('INVALID_REQUEST', 400)
    const search = url.searchParams.get('search') ?? ''
    if (search.length > 128 || /[\p{Cc}\p{Cf}]/u.test(search)) throw new HttpError('INVALID_REQUEST', 400)
    const options: AuthAccountListOptions = {
      search, state: (url.searchParams.get('state') ?? 'all') as AuthAccountListOptions['state'],
      role: (url.searchParams.get('role') ?? 'all') as AuthAccountListOptions['role'],
      page: page(url.searchParams.get('page'), 1), pageSize: page(url.searchParams.get('pageSize'), 20),
    }
    json(response, 200, core.listAccounts(options)); return true
  }
  if (url.pathname === ROOT + 'reset-password') {
    if (request.method !== 'POST') throw new HttpError('METHOD_NOT_ALLOWED', 405)
    if (url.search) throw new HttpError('INVALID_REQUEST', 400)
    if (!core.authorizeSession(current.session.id, 'platform.users.manage')) throw new AuthError('FORBIDDEN', 403)
    const input = await readJson(request, config)
    if (Object.keys(input).length !== 1 || typeof input.password !== 'string') throw new HttpError('INVALID_REQUEST', 400)
    await core.setManagedResetPassword(current.session.id, input.password, reset.storePassword)
    json(response, 200, { ok: true }); return true
  }
  throw new HttpError('NOT_FOUND', 404)
}
