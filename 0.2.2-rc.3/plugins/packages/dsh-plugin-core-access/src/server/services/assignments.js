import { find, requireAllowed as check } from '../../contracts/management.js'

export function assignRoles({ policy: p, roles, assignments }, org, requested) {
  const chosen = new Set(requested)
  for (const id of chosen) find(roles, id)
  for (const role of roles) {
    const existing = assignments.find(row => row.organization === org.id && row.role === role.id)
    // Preserve the issuer and membership history of every unchanged assignment.
    if (!!existing === chosen.has(role.id)) continue
    if (existing) {
      check(p.assign(org, role, 'revoke'))
      assignments.splice(assignments.indexOf(existing), 1)
    } else {
      check(p.assign(org, role, 'bind'))
      assignments.push({ organization: org.id, role: role.id, by: p.root ? null : p.actor, addedBy: {} })
    }
  }
}

export function recordMember(p, org, id, action) {
  for (const row of p.assigned(org)) {
    if (action && !p.root) row.addedBy[id] = { actor: p.actor, action }
    else delete row.addedBy[id]
  }
}
