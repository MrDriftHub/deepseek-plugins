import { ensure } from './protocol.js'

// Permissions come exclusively from the live DSH Peer, never a browser flag.
export function principal(auth, peer) {
  ensure(peer?.principal?.kind === 'dshAccount' && peer.signal instanceof AbortSignal && !peer.signal.aborted, 401, 'login')
  const identity = auth.identityOf(peer)
  ensure(identity, 401, 'login')
  const { user, session, authorization } = identity
  ensure(authorization.capabilities.includes('system.self.access'), 403, 'denied')
  return {
    owner: user.id, sessionId: session.id, version: authorization.version,
    admin: authorization.role === 'admin' && authorization.capabilities.includes('platform.settings.read'),
  }
}

export function revalidate(auth, peer, actor) {
  const now = principal(auth, peer)
  ensure(now.owner === actor.owner && now.sessionId === actor.sessionId &&
    now.version === actor.version && now.admin === actor.admin, 403, 'denied')
}

export const available = library => library && !library.closing && !library.deleting

// Callers must resolve the library through this peer's public RAG service first.
export const canMonitor = (actor, library) => available(library) && (actor.admin || library.owned === true)
