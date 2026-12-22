import { AccessError, find, requireAllowed as check } from '../../contracts/management.js'
import { at, territory } from '../policies/scope.js'
import { assignRoles, recordMember } from '../services/assignments.js'

export function changeOrganization(data, input) {
  const { policy: p, directory, assignments, roles, accounts } = data
  const { organizations: orgs } = directory
  const parent = input.parentId ? find(orgs, input.parentId) : undefined
  if (input.action === 'org.create') {
    check(p.can('identity.org', at(parent?.id ?? null)))
    return data.stage('directory', 'create', input)
  }
  const org = find(orgs, input.id)
  const here = at(org.id)
  check(p.can('identity.org', here))
  if (input.action === 'org.roles') {
    check(p.can('roles.view', here))
    assignRoles(data, org, input.roles)
  } else if (input.action === 'org.delete') {
    check(p.can('identity.org', here))
    data.stage('directory', 'delete', input)
    assignRoles(data, org, [])
  } else if (input.action === 'org.members') {
    for (const op of ['add', 'remove']) for (const id of input[op]) {
      const account = find(accounts, id)
      check(p.editMember(org, account, 'identity.org'))
      if (op === 'add') check(account.approval === 'approved' && account.enabled)
      data.stage('memberships', op, { id: org.id, account: id })
      recordMember(p, org, id, op === 'add' ? 'identity.org.add' : null)
    }
  } else {
    if (org.name !== input.name) check(p.can('identity.org', here))
    if (parent?.id !== org.parentId) {
      const key = 'identity.org'
      check(p.can(key, here) && p.can(key, at(org.parentId ?? null)) && p.can(key, at(parent?.id ?? null)))
      if (parent && p.covers(here, at(parent.id))) throw new AccessError(422, 'parent')
      for (const child of orgs.filter(row => p.covers(here, at(row.id)))) {
        check(child.members.every(id => p.target(find(accounts, id), key)))
      }
      for (const assignment of assignments) {
        // A move can change the reach of existing grants on either path.
        const scope = territory(assignment)
        if (p.covers(here, scope) || p.covers(scope, here) !== p.covers(scope, at(parent?.id ?? null))) {
          const role = find(roles, assignment.role)
          check(p.manageRole(role, 'edit') && p.control(role, 'roles.view'))
        }
      }
      data.stage('directory', 'move', input)
    }
    if (org.name !== input.name) data.stage('directory', 'rename', input)
  }
  return org.id
}
