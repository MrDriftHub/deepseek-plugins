import { catalog } from '../registry/permissions.js'
import { createTickets } from '../registry/tickets.js'
import { resolveAuthority } from '../policies/scope.js'
import { AccessError, command, roleState, requireAllowed as check } from '../../contracts/management.js'
import { policyFor } from '../policies/management.js'
import { accessEvent, captureChange, rejection } from './audit.js'
import { project } from './view.js'
import { changeAccount } from './members.js'
import { changeOrganization } from './organizations.js'
import { changeRole } from '../services/roles.js'
import { publicServices } from '../services/management.js'

export function createAccess(repository, directory, auth, accounts, changed, audit,
  { tickets = createTickets(), permissions, memberships } = {}) {
  permissions ??= catalog(() => invalidate('catalog'))
  let state = roleState.parse(repository.initial)
  let generation = 0
  let authority
  let pending
  let closed = false
  function snapshot(kind) {
    return tickets.invoke(kind === 'account' ? accounts : directory, 'snapshot', kind + '.read')
  }
  function invalidate(...kinds) {
    authority = undefined
    generation++
    if (!closed) changed(...kinds)
  }
  function identify(peer) {
    if (closed || peer?.principal?.kind !== 'dshAccount' || peer.signal.aborted) return
    const actor = auth.identityOf(peer)
    if (actor?.authorization.enabled && actor.authorization.approval === 'approved') return actor
  }
  function live(id) {
    const actor = auth.authorizeUser(id, 'system.self.access')
    return actor?.user.id === id && actor.authorization.enabled && actor.authorization.approval === 'approved'
  }
  function graph() {
    return authority ??= resolveAuthority(state, snapshot('directory'), permissions, live)
  }
  function allowed(id, root, key, target) {
    if (closed) return false
    if (root) return permissions.effective().includes(key)
    return graph().has(id, key, target)
  }
  const authorize = Object.freeze({
    canAccount(id, key, target) {
      return !!id && !closed && live(id) && allowed(id, auth.isDeploymentAccount(id), key, target)
    },
    can(peer, key, target) {
      const actor = identify(peer)
      return !!actor && allowed(actor.user.id, auth.isDeploymentAdministrator(peer), key, target)
    },
  })
  function grants(peer) {
    const actor = identify(peer)
    if (!actor) return []
    if (auth.isDeploymentAdministrator(peer)) return permissions.effective()
    return [...new Set(graph().entries(actor.user.id).flatMap(entry => [...entry.use]))]
  }
  // Compare authority locally. Only effective keys are sent to the client.
  function scopeSignature(peer) {
    if (auth.isDeploymentAdministrator(peer)) return 'deployment'
    const actor = identify(peer)
    if (!actor) return
    const authority = graph()
    return JSON.stringify(authority.entries(actor.user.id).map(edge =>
      [edge.scope.scope, authority.territoryOf(edge.scope), [...edge.use].sort(), [...edge.give].sort()]))
  }
  function context(peer, actor, section) {
    const draft = snapshot('directory')
    const draftAccess = structuredClone(state)
    const policy = policyFor(actor.user.id, auth.isDeploymentAdministrator(peer), graph(), draft, draftAccess, permissions)
    function stage(kind, method, input) {
      const provider = kind === 'directory' ? directory : memberships
      return tickets.invoke(provider, method, kind + '.' + method, { draft, input })
    }
    const people = section === 'roles' || section === 'permissions' ? [] : snapshot('account')
    return { ...draftAccess, stage, policy, directory: draft, catalog: permissions, accounts: people }
  }
  async function write(peer, actor, input, data, req) {
    const changesSince = captureChange(input, state, data.directory)
    const previous = state.roles.find(role => role.id === input.id)
    const targetName = input.name ?? previous?.name
      ?? data.directory.organizations.find(row => row.id === input.id)?.name
      ?? data.accounts.find(row => row.id === input.id)?.username
    if (input.revision !== state.revision || input.directoryRevision !== data.directory.revision) {
      throw new AccessError(409, 'conflict')
    }
    const start = generation
    function guard() {
      const current = identify(peer)
      check(current && current.user.id === actor.user.id && current.session.id === actor.session.id
        && auth.isDeploymentAdministrator(peer) === data.policy.root)
      if (generation !== start) throw new AccessError(409, 'conflict')
    }
    let account
    let targetId = input.id
    if (input.action.startsWith('role.')) targetId = changeRole(data, input)
    else if (input.action.startsWith('org.')) targetId = changeOrganization(data, input)
    else account = changeAccount(data, input)
    const changes = []
    if (JSON.stringify(data.roles) !== JSON.stringify(state.roles)) changes.push('roles')
    if (JSON.stringify(data.assignments) !== JSON.stringify(state.assignments)) changes.push('assignments')
    const directoryChanged = JSON.stringify(data.directory) !== JSON.stringify(snapshot('directory'))
    async function finish(saveDirectory, publishDirectory) {
      guard()
      const next = changes.length > 0 && roleState.parse({
        revision: state.revision + 1, roles: data.roles, assignments: data.assignments,
      })
      // The account service serializes changes to credentials. Its write can
      // enlist the other two repositories without exposing database handles.
      const related = {
        auditByCaller: true,
        async stage(transaction) {
          if (saveDirectory) await saveDirectory(transaction)
          if (next) await repository.save(transaction, state, next)
          guard()
        },
        committed() {
          if (next) { state = next; authority = undefined }
          publishDirectory?.()
        },
      }
      if (account) {
        const method = { cancel: 'delete', reset: 'resetPassword' }[account.operation] ?? account.operation
        await tickets.invoke(accounts, method, 'account.' + method, {
          ...account, session: actor.session.id, guard, related,
        })
      } else {
        await repository.transaction(related.stage)
        related.committed()
      }
    }
    if (directoryChanged) await tickets.invoke(directory, 'commit', 'directory.commit', { draft: data.directory, guard, finish })
    else await finish()
    if (changes.length) invalidate(...changes)
    audit(accessEvent(req, actor, input, 200, changesSince(state), targetId, targetName))
  }
  async function execute(peer, raw, req) {
    let actor, input
    try {
      actor = identify(peer)
      check(actor)
      const parsed = command.safeParse(raw)
      if (!parsed.success) throw new AccessError(400, 'invalid')
      input = parsed.data
      if (pending && input.action === 'read') {
        await pending.catch(() => {})
        check(identify(peer)?.session.id === actor.session.id)
      }
      check(authorize.can(peer, 'accounts.view'))
      if (pending) throw new AccessError(409, 'conflict')
      if (input.action === 'read') return project(context(peer, actor, input.section), input.section)
      // Reserve the write slot before entering a provider. All mutating paths
      // use both revisions, even when the caller changed just one field.
      pending = Promise.resolve().then(() => write(peer, actor, input, context(peer, actor), req))
      try { await pending } finally { pending = undefined }
      return { ok: true }
    } catch (error) {
      if (error?.code === 'WRITE_OUTCOME_UNKNOWN') { closed = true; authority = undefined; changed() }
      const { status, reason } = rejection(error)
      audit(accessEvent(req, actor, input, status, { reason }))
      throw error
    }
  }
  return {
    registry: permissions.registry, identify, invalidate, authorize, grants, scopeSignature,
    ...publicServices(execute),
    async close() {
      closed = true
      await pending
    },
  }
}
