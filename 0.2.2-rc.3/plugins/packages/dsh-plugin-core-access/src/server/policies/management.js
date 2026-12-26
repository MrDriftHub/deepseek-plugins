import { at, territory } from './scope.js'

export const sections = ['accounts.members', 'identity.org', 'roles.view']

export function policyFor(actor, root, graph, directory, { roles, assignments }, catalog) {
  const { covers, homes, organizations } = graph
  const can = (key, scope) => root || graph.has(actor, key, scope)
  const give = (key, scope) => root || graph.has(actor, key, scope, true)
  const member = (key, id) => root || graph.memberIn(actor, key, id)
  const assigned = org => assignments.filter(row => row.organization === org.id)
  const affected = role => assignments.filter(row => row.role === role.id)
  const inAccount = id => assignments.filter(row => homes.get(id)?.includes(row.organization))
  const definitions = new Map(roles.map(role => [role.id, role]))
  const contains = (org, key) => can(key, at(org.id)) && org.members.every(id => member(key, id))
  const grantable = (role, scope) => root || (catalog.valid(role.permissions)
    && role.permissions.every(key => give(key, scope)))
  const accessible = (row, key) => {
    const org = organizations.get(row.organization)
    return org && !org.members.includes(actor) && contains(org, key) && can(key, territory(row))
  }

  // Changing a shared definition affects every organization that selected it.
  // Unassigned drafts belong to their creator until the first assignment.
  function control(role, key) {
    if (root) return true
    const rows = affected(role)
    return rows.length ? rows.every(row => accessible(row, key))
      : role.createdBy === actor && can(key)
  }
  const ownsKey = (role, key) => {
    const rows = affected(role)
    return rows.length ? rows.every(row => give(key, territory(row))) : give(key)
  }
  const manageRole = role => control(role, 'roles.view')
    && role.permissions.every(key => ownsKey(role, key))
  const visible = role => root || (can('roles.view') && (affected(role).length
    ? affected(role).every(row => can('roles.view', at(row.organization)))
    : role.createdBy === actor || role.createdBy === null))
  const assign = (org, role, op) => {
    if (root) return true
    const key = 'roles.view'
    const scope = at(org.id)
    return (role.createdBy === null || role.createdBy === actor || affected(role).length > 0)
      && !org.members.includes(actor) && contains(org, key) && can(key, scope)
      && grantable(role, scope)
      && (op === 'revoke' || role.permissions.every(k => !role.authors[k]
        || (graph.has(role.authors[k], 'roles.view', scope) && graph.has(role.authors[k], k, scope, true))))
  }
  const handles = (row, key) => can(key, territory(row)) && grantable(definitions.get(row.role), territory(row))
  const target = (account, key) => account && !account.protected && account.id !== actor
    && member(key, account.id) && (root || (account.role !== 'admin' && !account.settingsAccess
      && inAccount(account.id).every(row => handles(row, key))))
  const editMember = (org, account, key) => target(account, key) && can(key, at(org.id))
    && assigned(org).every(row => handles(row, key))
  const accountActions = account => {
    const options = account.approval === 'pending' ? ['approve', 'cancel']
      : account.approval !== 'approved' ? ['cancel'] : ['reset', account.enabled ? 'disable' : 'enable', 'cancel']
    return options.filter(op => target(account, 'accounts.members'))
  }
  const scopes = key => directory.organizations.filter(org => can(key, at(org.id))).map(org => org.id)
  return { actor, root, can, member, assigned, affected, inAccount, ownsKey,
    control, manageRole, visible, assign, target, editMember, accountActions, scopes, covers }
}
