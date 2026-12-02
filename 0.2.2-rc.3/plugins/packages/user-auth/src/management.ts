/** User-only account administration over the same server authority as login. */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { AuthCore } from './core.js'
import type { AuthAccountListOptions, AuthIdentity } from './types.js'
import type { AuthConfig } from './config.js'
import { AuthError } from './types.js'
import { HttpError, json, readJson } from './http.js'

const ROOT = '/auth/manage/v1/'
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}'
const actionPath = new RegExp(`^${ROOT}users/(${UUID})/(approve|reject|enable|disable|role|authorize|revoke|modify|delete|reset)$`)

interface AccountResetControl {
  readPassword(): Promise<string>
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
  const match = actionPath.exec(url.pathname)
  if (!match) throw new HttpError('NOT_FOUND', 404)
  if (request.method !== 'POST') throw new HttpError('METHOD_NOT_ALLOWED', 405)
  if (url.search) throw new HttpError('INVALID_REQUEST', 400)
  const input = await readJson(request, config)
  if (match[2] === 'reset') {
    if (Object.keys(input).some(key => key !== 'version') || !Number.isSafeInteger(input.version) || Number(input.version) < 1) throw new HttpError('INVALID_REQUEST', 400)
    const userId = match[1]!
    const account = await core.resetManagedAccount(current.session.id, userId, Number(input.version), reset.readPassword)
    json(response, 200, { account }); return true
  }
  if (match[2] === 'modify') {
    if (Object.keys(input).some(key => !['version', 'role', 'settingsAccess'].includes(key))
      || !Number.isSafeInteger(input.version)
      || ('settingsAccess' in input && typeof input.settingsAccess !== 'boolean')) throw new HttpError('INVALID_REQUEST', 400)
    const account = await core.modifyManagedAccount(current.session.id, match[1]!, Number(input.version), input.role, input.settingsAccess)
    json(response, 200, { account }); return true
  }
  if (match[2] === 'delete') {
    if (Object.keys(input).some(key => key !== 'version') || !Number.isSafeInteger(input.version)) throw new HttpError('INVALID_REQUEST', 400)
    await core.deleteManagedAccount(current.session.id, match[1]!, Number(input.version))
    json(response, 200, { deleted: true }); return true
  }
  const action = match[2] as 'approve' | 'reject' | 'enable' | 'disable' | 'role' | 'authorize' | 'revoke'
  const allowed = action === 'role' ? ['version', 'role'] : ['version']
  if (Object.keys(input).some(key => !allowed.includes(key)) || !Number.isSafeInteger(input.version) || Number(input.version) < 1
    || (action === 'role' && !['admin', 'member'].includes(String(input.role)))) throw new HttpError('INVALID_REQUEST', 400)
  const account = await core.manageAccount(current.session.id, match[1]!, action, Number(input.version), input.role as 'admin' | 'member' | undefined)
  json(response, 200, { account }); return true
}
