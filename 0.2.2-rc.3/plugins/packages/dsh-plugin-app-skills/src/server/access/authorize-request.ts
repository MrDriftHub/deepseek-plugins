import type { IncomingMessage } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import { MARKET_PATH, PERSONAL_SKILLS_PATH, MarketError, object } from '../../contracts/market.js'
import type { PublicationActor } from '../../contracts/persistence.js'
import {
  ACCOUNT_CHANGED_EVENT, assertAuthority, CAPABILITY_ACCESS, HOST_AUTH_SERVICE, SESSION_REVOKED_EVENT,
  type HostAccount, type HostAuthorizationService, type HostState,
} from './host-state.js'

interface RequestIdentity { user: { id: string }; session: { id: string } }
interface CentralAuth extends HostAuthorizationService {
  resolveManagementRequest(request: IncomingMessage): RequestIdentity | undefined
  authorizeSession(sessionId: string, capability: string): (RequestIdentity & HostAccount) | undefined
}

export async function authorizeRequest(
  ctx: Context, host: HostState, request: IncomingMessage, disconnect: AbortSignal, lifetime: AbortSignal,
) {
  const path = request.url ?? ''
  const auth = ctx.get(HOST_AUTH_SERVICE) as CentralAuth | undefined
  if (!auth?.resolveManagementRequest || !auth.authorizeSession) throw new MarketError('STATE_UNAVAILABLE', 503)
  let identity: RequestIdentity | undefined
  try { identity = auth.resolveManagementRequest(request) }
  catch { throw new MarketError('FORBIDDEN', 403) }
  if (!identity || auth.authorizeSession(identity.session.id, CAPABILITY_ACCESS)?.user.id !== identity.user.id) throw new MarketError('UNAUTHENTICATED', 401)
  const { user: { id: accountId }, session: { id: sessionId } } = identity
  const page = path === PERSONAL_SKILLS_PATH || path.startsWith(PERSONAL_SKILLS_PATH + '/')
    ? 'skills.browse.personal' : 'skills.browse.store'
  const icon = request.method === 'GET' && path.startsWith(MARKET_PATH + '/icon/')
  const can = (key: string) => (ctx.get('access.authorize') as { canAccount(id: string, key: string): boolean } | undefined)
    ?.canAccount(accountId, key) === true
  const allowed = () => can('skills.browse') && (can(page) || (icon && can('skills.browse.personal')))
  const checkPermission = () => {
    if (!allowed()) throw new MarketError('FORBIDDEN', 403)
  }
  checkPermission()
  const sessionOwnsAccount = () => allowed() && auth.authorizeSession(sessionId, CAPABILITY_ACCESS)?.user.id === accountId
  const access = await host.access(accountId)
  if (!access) throw new MarketError('UNAUTHENTICATED', 401)
  const revision = host.revision(accountId)
  const publicationActor = async (): Promise<PublicationActor> => {
    disconnect.throwIfAborted()
    lifetime.throwIfAborted()
    await assertAuthority(host, access, revision)
    checkPermission()
    const current = auth.authorizeSession(sessionId, CAPABILITY_ACCESS)
    if (current?.user.id !== accountId) throw new MarketError('AUTHORIZATION_REVOKED', 403)
    return { accountId, canPublish: access.canPublish, admin: current.authorization.role === 'admin' }
  }
  async function withAuthorization<T>(run: (signal: AbortSignal, check: () => Promise<void>) => Promise<T>): Promise<T> {
    if (!access?.canBrowse) throw new MarketError('FORBIDDEN', 403)
    const revoked = new AbortController()
    const revoke = () => revoked.abort(new MarketError('AUTHORIZATION_REVOKED', 403))
    const events = ctx as unknown as { on(event: string, listener: (value: unknown) => void): () => void }
    const offRoles = events.on('access/changed', () => { if (!allowed()) revoke() })
    const offSession = events.on(SESSION_REVOKED_EVENT, value => { if (value === sessionId) revoke() })
    const offAccount = events.on(ACCOUNT_CHANGED_EVENT, value => { if (object(value) && value.userId === accountId) revoke() })
    const signal = AbortSignal.any([disconnect, lifetime, revoked.signal, AbortSignal.timeout(60000)])
    const check = async () => {
      signal.throwIfAborted()
      await assertAuthority(host, access, revision)
      if (!sessionOwnsAccount()) throw new MarketError('AUTHORIZATION_REVOKED', 403)
    }
    try {
      await check()
      return await run(signal, check)
    } catch (error) {
      revoked.signal.throwIfAborted()
      throw error
    } finally { offRoles(); offSession(); offAccount() }
  }

  const verifySession = async () => {
    await assertAuthority(host, access, revision)
    if (!sessionOwnsAccount()) throw new MarketError('AUTHORIZATION_REVOKED', 403)
    checkPermission()
  }

  async function verifyPublisher() {
    if (!sessionOwnsAccount()) throw new MarketError('AUTHORIZATION_REVOKED', 403)
    const current = await host.access(accountId)
    if (!current) throw new MarketError('UNAUTHENTICATED', 401)
    if (!current.canPublish) throw new MarketError('FORBIDDEN', 403)
  }

  return { accountId, access, checkPermission, verifySession, verifyPublisher, publicationActor, withAuthorization }
}

export type MarketSession = Awaited<ReturnType<typeof authorizeRequest>>
