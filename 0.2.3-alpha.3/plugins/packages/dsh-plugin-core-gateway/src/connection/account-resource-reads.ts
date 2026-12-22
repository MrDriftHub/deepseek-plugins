import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionFetchHandler, HostConnectionHandle, PeerScope } from '@deepseek-ai/dsh-client-connection'
import { HttpError } from './http.js'
import { authentication } from '../authentication.js'
import { sessionOwnership } from '../access/services.js'

const routes = new Map<string, { methods: readonly string[]; coordinates: readonly string[] }>([
  ['/api/session.markdown', { methods: ['GET', 'HEAD'], coordinates: [] }],
  ['/api/changes.summary', { methods: ['GET'], coordinates: ['seq'] }],
  ['/api/changes.diff', { methods: ['GET'], coordinates: ['seq', 'index'] }],
])

function requiredQueryParameter(query: URLSearchParams, name: string): string {
  const [value, ...extra] = query.getAll(name)
  if (!value || extra.length !== 0 || /[\u0000-\u001f\u007f]/u.test(value)) throw new HttpError('INVALID_RESOURCE_READ', 400)
  return value
}

/** Hand selected, authorized reads to the original handlers through an internal Peer. */
export function createAccountResourceReads(ctx: Context, connection: HostConnectionHandle) {
  const owner = connection.createPeer({ principal: { kind: 'owner' }, interactions: 'none' })
  ctx.effect(() => () => owner.dispose(), 'account resource reads: dispose carrier peer')

  function account(peer: PeerScope) {
    return peer.principal.kind === 'dshAccount' && !peer.signal.aborted
      ? authentication(ctx)?.identityOf(peer)
      : undefined
  }

  function authorizeSession(peer: PeerScope, sessionId: string): void {
    const identity = account(peer)
    const ownership = sessionOwnership(ctx)
    if (identity === undefined || typeof ownership?.ownsSession !== 'function' || ownership.ownsSession(identity.user.id, sessionId) !== true) {
      throw new HttpError('FORBIDDEN', 403)
    }
  }

  return async (request: Request, peer: PeerScope, carrier: ConnectionFetchHandler): Promise<Response | undefined> => {
    const url = new URL(request.url)
    const route = routes.get(url.pathname)
    if (!route?.methods.includes(request.method)) return undefined
    const sessionId = requiredQueryParameter(url.searchParams, 'sessionId')
    if (sessionId.length > 256 || url.searchParams.size !== route.coordinates.length + 1) throw new HttpError('INVALID_RESOURCE_READ', 400)
    for (const coordinate of route.coordinates) {
      const value = requiredQueryParameter(url.searchParams, coordinate)
      if (/[^0-9]/u.test(value) || !Number.isSafeInteger(Number(value))) throw new HttpError('INVALID_RESOURCE_READ', 400)
    }
    const authorize = () => authorizeSession(peer, sessionId)
    authorize()
    const signal = AbortSignal.any([request.signal, peer.signal, owner.signal])
    signal.throwIfAborted()
    const response = await carrier.fetch(new Request(url, { method: request.method, headers: request.headers, signal }), owner)
    try {
      signal.throwIfAborted()
      authorize()
    } catch (error) {
      await response.body?.cancel().catch(() => {})
      throw error
    }
    const headers = new Headers(response.headers)
    headers.set('cache-control', 'private, no-store')
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
  }
}
