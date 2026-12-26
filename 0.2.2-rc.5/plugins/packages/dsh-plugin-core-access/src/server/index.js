import { createAccess } from './management/transaction.js'
import { registerManagement } from './routes/management.js'
import { watch } from './routes/events.js'
import { createTickets } from './registry/tickets.js'
import { catalog } from './registry/permissions.js'

export const name = 'core-access'
export const inject = []

export function apply(ctx) {
  const tickets = createTickets()
  let active
  const permissions = catalog(() => {
    active?.invalidate('catalog')
    ctx.emit('access/catalog-changed')
  })
  ctx.provide('access.permissions', permissions.registry)
  ctx.provide('access.tickets', tickets.verifier)
  ctx.effect(() => permissions.registry.register({
    id: 'roles', label: '角色与权限', children: [
      { id: 'view', label: '角色与权限', type: 'page' },
    ],
  }))
  ctx.inject(['persistence.iam', 'userAuth', 'identity.directory', 'identity.memberships', 'authentication.accounts'],
    async scope => {
      const access = await mount(scope, tickets, permissions)
      active = access
      scope.effect(() => () => { if (active === access) active = undefined })
    })
}

async function mount(ctx, tickets, permissions) {
  const auth = ctx.get('userAuth')
  const listeners = new Map()
  const refresh = (kind, ...related) => {
    for (const notify of listeners.keys()) notify(kind)
    for (const topic of [kind, ...related]) {
      if (topic === 'roles' || topic === 'assignments') ctx.emit('access/' + topic + '-changed')
    }
    if (kind !== 'registration') ctx.emit('access/changed')
  }
  const audit = event => {
    const unavailable = () => ctx.logger.warn('Access audit unavailable')
    try { ctx.get('monitoring.events')?.record(event)?.catch(unavailable) }
    catch { unavailable() }
  }
  /** @type {import('../contracts/persistence.js').AccessPersistenceV1} */
  const storage = ctx.get('persistence.iam')
  if (storage.version !== 1) throw new Error('Unsupported IAM persistence version')
  const repository = {
    initial: await storage.access.load(),
    save: (...args) => storage.access.save(...args),
    transaction: run => storage.transaction(run),
  }
  const access = createAccess(repository, ctx.get('identity.directory'), auth, ctx.get('authentication.accounts'),
    refresh, audit, { tickets, permissions, memberships: ctx.get('identity.memberships') })
  ctx.effect(() => () => access.close(), 'access: release roles')
  for (const name of ['management', 'authorize', 'roles', 'assignments']) ctx.provide('access.' + name, access[name])
  ctx.on('identity/organizations-changed', () => access.invalidate('organizations'))
  ctx.on('identity/memberships-changed', () => access.invalidate('memberships'))
  ctx.on('user-auth/account-changed', () => access.invalidate('accounts'))
  ctx.on('user-auth/registered', () => refresh('registration'))
  ctx.inject(['webServer'], active => {
    registerManagement(active, auth, access.management, audit)
    active.effect(() => () => { for (const end of listeners.values()) end() }, 'access: stop subscriptions')
    const route = (path, handler) => active.effect(() => active.webServer.register({
      kind: 'exact', path: '/api/access/' + path, auth: 'required', handler,
    }), 'access: ' + path)
    route('events', (req, res, peer) => watch(access, listeners, req, res, peer))
  })
  return access
}
