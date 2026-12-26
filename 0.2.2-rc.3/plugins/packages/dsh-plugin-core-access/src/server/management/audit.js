// Audit the normalized command and committed differences only. Neither a
// management view nor the submitted request body belongs in the audit log.
function difference(values, previous) {
  const existing = new Set(previous)
  return values.filter(value => !existing.has(value))
}

export function captureChange(input, before, directory) {
  const previous = before.roles.find(role => role.id === input.id)
  const members = input.action === 'org.members'
    ? directory.organizations.find(org => org.id === input.id)?.members.slice() : undefined
  return after => {
    const details = { revision: after.revision }
    if (input.action === 'role.permissions' || input.action === 'role.delete') {
      const current = after.roles.find(role => role.id === input.id)
      const permissions = current?.permissions ?? []
      const delegable = current?.delegable ?? []
      Object.assign(details, {
        previousPermissions: previous.permissions, permissions,
        added: difference(permissions, previous.permissions), removed: difference(previous.permissions, permissions),
        previousDelegable: previous.delegable, delegable,
        addedDelegable: difference(delegable, previous.delegable),
        removedDelegable: difference(previous.delegable, delegable),
      })
    } else if (input.action === 'org.roles' || input.action === 'org.delete') {
      const roles = state => state.assignments.filter(row => row.organization === input.id).map(row => row.role)
      const previousRoleIds = roles(before)
      const roleIds = roles(after)
      Object.assign(details, { previousRoleIds, roleIds,
        addedRoleIds: difference(roleIds, previousRoleIds), removedRoleIds: difference(previousRoleIds, roleIds) })
    } else if (members) {
      const current = directory.organizations.find(org => org.id === input.id).members
      details.added = difference(current, members)
      details.removed = difference(members, current)
    }
    return details
  }
}

export function accessEvent(req, actor, input, status, details, targetId = input?.id, targetName) {
  const operation = input?.action ?? 'request'
  const ok = status === 200
  const { revision, added, removed, addedRoleIds, removedRoleIds, reason } = details
  const requestData = { operation, targetId: input?.id, revision: input?.revision, directoryRevision: input?.directoryRevision }
  if (ok && operation === 'role.permissions') Object.assign(requestData, { permissions: input.permissions, delegable: input.delegable })
  if (ok && operation === 'org.roles') requestData.roleIds = input.roles
  return {
    req, action: 'access.' + operation, source: req ? 'Web' : 'Server',
    actorType: actor ? 'user' : 'unknown', actorId: actor?.user.id, actorName: actor?.user.username,
    targetType: input?.section ?? operation.split('.')[0], targetId, targetName, status,
    outcome: ok ? 'success' : [401,403,429].includes(status) ? 'deny' : 'failure',
    details, requestData, responseData: { ok, status, reason, revision, added, removed, addedRoleIds, removedRoleIds },
  }
}

const reasons = new Set(['duplicate', 'members', 'referenced', 'children', 'parent',
  'permission', 'conflict', 'denied', 'invalid', 'missing', 'unavailable'])

export function rejection(error) {
  const status = [400, 401, 403, 404, 409, 422, 429].includes(error.status) ? error.status : 503
  const fallback = { 403: 'denied', 409: 'conflict', 404: 'missing' }
  return { status, reason: reasons.has(error.message) ? error.message : fallback[status] ?? 'unavailable' }
}
