import { at } from '../policies/scope.js'
import { sections } from '../policies/management.js'
import { requireAllowed as check } from '../../contracts/management.js'

const brief = ({ id, name }) => ({ id, name })
const compact = ({ id, displayName, username }) => ({ id, displayName, username })

function roleOptions(org, roles, p) {
  if (!p.can('roles.view', at(org.id))) return []
  const assigned = p.assigned(org)
  return roles.flatMap(role => {
    const current = assigned.find(row => row.role === role.id)
    const editable = p.assign(org, role, current ? 'revoke' : 'bind')
    if (!current && !editable) return []
    return [{ ...brief(role), selected: !!current, editable }]
  })
}

// Project before returning names or picker choices. Do not expose the issuers
// of assignments or account data outside the caller's administrative reach.
export function project({ revision, directory, accounts, roles, catalog, policy: p }, section) {
  const tabs = sections.filter(key => p.can(key))
  const allowed = { members: 'accounts.members', organizations: 'identity.org', roles: 'roles.view', permissions: 'roles.view' }
  check(tabs.length && (!section || tabs.includes(allowed[section])))
  const include = key => (!section || section === key) && tabs.includes(allowed[key])
  const { organizations } = directory
  // Database row order is not stable across reconnects. Use the same order for
  // the organization table, the picker and the corresponding action lists.
  const candidates = accounts.filter(a => a.approval !== 'rejected' && !a.protected)
    .sort((a, b) => a.username.localeCompare(b.username) || a.id.localeCompare(b.id))
  const choices = organizations.filter(o => tabs.some(key => p.can(key, at(o.id))))
  const entry = account => {
    const ids = new Set(p.inAccount(account.id).map(row => row.role))
    return { ...compact(account), approval: account.approval, enabled: account.enabled,
      organizations: choices.filter(o => o.members.includes(account.id)).map(brief),
      roles: roles.filter(role => ids.has(role.id)).map(brief) }
  }
  const people = !include('members') ? [] : candidates.filter(a => p.member('accounts.members', a.id)).map(account => ({
    ...entry(account), version: account.version, createdAt: account.createdAt, actions: p.accountActions(account),
  })).sort((a, b) => Number(b.approval === 'pending') - Number(a.approval === 'pending')
    || b.createdAt - a.createdAt || a.username.localeCompare(b.username))
  const orgs = !include('organizations') ? [] : choices.filter(o => p.can('identity.org', at(o.id))).map(org => {
    const actions = ['edit', 'move', 'delete', 'add', 'remove']
    const members = candidates.filter(a => org.members.includes(a.id) && p.member('identity.org', a.id))
    const options = roleOptions(org, roles, p)
    if (p.root || options.some(item => item.editable)) actions.push('roles')
    const moveParents = actions.includes('move') && p.can('identity.org', at(org.parentId ?? null))
      ? [null, ...choices.map(item => item.id)].filter(id => !p.covers(at(org.id), at(id))
        && p.can('identity.org', at(id))) : []
    return { ...brief(org), moveParents, actions, parentId: org.parentId, members: members.map(entry), options,
      add: candidates.filter(a => a.enabled && a.approval === 'approved' && !org.members.includes(a.id)
        && p.editMember(org, a, 'identity.org')).map(a => a.id),
      remove: members.filter(a => p.editMember(org, a, 'identity.org')).map(a => a.id) }
  })
  const keys = catalog.effective().filter(key => !catalog.fixed(key)).sort()
  const visibleRoles = !include('roles') ? [] : roles.filter(p.visible).map(role => {
    const { id, name, permissions, delegable } = role
    const actions = ['edit', 'permissions', 'delete'].filter(op => op === 'permissions'
      ? p.control(role, 'roles.view') : p.manageRole(role, op))
    return { id, name, permissions, delegable, count: p.affected(role).length, actions,
      allowed: actions.includes('permissions') ? keys.filter(key => p.ownsKey(role, key)) : [] }
  })
  const selectable = candidates.filter(a => orgs.some(org => org.add.includes(a.id))).map(compact)
  return { revision, directoryRevision: directory.revision, tabs, people, selectable, orgs,
    scopes: include('organizations') || include('members') ? choices.map(brief) : [],
    approvals: include('members') ? p.scopes('accounts.members') : [],
    orgParents: !include('organizations') ? [] : [...(p.can('identity.org', at(null)) ? [null] : []), ...p.scopes('identity.org')],
    createRole: include('roles') && p.can('roles.view'), roles: visibleRoles, catalog: include('roles') || include('permissions') ? catalog.list() : [] }
}
