import { randomUUID } from 'node:crypto'
import { AccessError, find, requireAllowed as check } from '../../contracts/management.js'

const normalized = name => name.normalize('NFKC').toLowerCase()
function uniqueName(roles, input) {
  if (roles.some(r => r.id !== input.id && normalized(r.name) === normalized(input.name))) {
    throw new AccessError(409, 'duplicate')
  }
}

export function changeRole({ policy: p, roles, assignments, catalog }, input) {
  if (input.action === 'role.create') {
    check(p.can('roles.view'))
    uniqueName(roles, input)
    const id = randomUUID()
    roles.push({ id, name: input.name, createdBy: p.root ? null : p.actor, permissions: [], delegable: [], authors: {} })
    return id
  }
  const role = find(roles, input.id)
  if (input.action === 'role.delete') {
    check(p.manageRole(role, 'delete'))
    roles.splice(roles.indexOf(role), 1)
    for (let i = assignments.length - 1; i >= 0; i--) {
      if (assignments[i].role === role.id) assignments.splice(i, 1)
    }
  } else if (input.action === 'role.edit') {
    check(p.manageRole(role, 'edit'))
    uniqueName(roles, input)
    role.name = input.name
  } else {
    check(p.control(role, 'roles.view'))
    const { permissions, delegable } = input
    if (!catalog.valid(permissions) || !catalog.valid(delegable)
      || !delegable.every(key => permissions.includes(key))) throw new AccessError(422, 'permission')
    for (const key of new Set([...role.permissions, ...permissions])) {
      if (role.permissions.includes(key) === permissions.includes(key)
        && role.delegable.includes(key) === delegable.includes(key)) continue
      check(p.ownsKey(role, key))
      if (p.root || !permissions.includes(key)) delete role.authors[key]
      else role.authors[key] = p.actor
    }
    Object.assign(role, { permissions, delegable })
  }
  return role.id
}
