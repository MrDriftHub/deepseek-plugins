import { evaluationAccess } from '../permissions.js'
import { ensure } from './protocol.js'

// Every operation must explicitly opt in. Never trust a browser-provided role.
const actions = {
  libraries: 'visible', dashboard: 'dashboard', questions: 'questions', tasks: 'tasks',
  report: 'report', detail: 'report', monitor: 'monitor',
  save: 'edit', remove: 'edit', models: 'generate', generation: 'generate', generate: 'generate',
  dismissGeneration: 'generate', reviewGeneration: 'generate', saveGenerated: 'generate',
  candidates: 'create', estimate: 'create', run: 'create', cancel: 'cancel', removeRun: 'removeRun',
}

export function principal(auth, peer, can, action) {
  ensure(peer?.principal?.kind === 'dshAccount' && peer.signal instanceof AbortSignal && !peer.signal.aborted, 401, 'login')
  const identity = auth.identityOf(peer)
  ensure(identity, 401, 'login')
  const { user, session, authorization } = identity
  ensure(authorization?.enabled === true && authorization.approval === 'approved' &&
    Array.isArray(authorization.capabilities) && authorization.capabilities.includes('system.self.access'), 403, 'denied')
  const access = evaluationAccess(key => can(peer, key))
  // The global aggregate covers other owners. A page grant alone only
  // selects monitoring views for libraries owned by this account.
  access.global = access.monitor && authorization.role === 'admin' && authorization.capabilities.includes('platform.settings.read')
  const allowed = action === 'documents' ? access.edit || access.generate : access[actions[action]]
  ensure(allowed === true, 403, 'denied')
  return { owner: user.id, sessionId: session.id, version: authorization.version, access, action, can }
}

export function revalidate(auth, peer, actor) {
  const now = principal(auth, peer, actor.can, actor.action)
  ensure(now.owner === actor.owner && now.sessionId === actor.sessionId &&
    now.version === actor.version && Object.keys(actor.access).every(key => actor.access[key] === now.access[key]), 403, 'denied')
}

export const available = library => library && !library.closing && !library.deleting

// Callers must resolve the library through this peer's public RAG service first.
export const canMonitor = (actor, library) => actor.access.monitor && available(library) &&
  (actor.access.global || library.owned === true)
