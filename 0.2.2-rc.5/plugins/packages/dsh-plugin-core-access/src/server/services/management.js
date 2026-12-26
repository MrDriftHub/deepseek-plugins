// The typed entry points use exactly the same checks and revision guards as HTTP.
export function publicServices(execute) {
  const read = section => peer => execute(peer, { action: 'read', section })
  const write = action => (peer, input) => execute(peer, { ...input, action })
  return {
    management: Object.freeze({ execute, readMembers: read('members'), readOrganizations: read('organizations'),
      readRoles: read('roles'), readPermissions: read('permissions') }),
    roles: Object.freeze({ list: read('roles'), create: write('role.create'), rename: write('role.edit'),
      configure: write('role.permissions'), delete: write('role.delete') }),
    assignments: Object.freeze({ list: read('organizations'), replace: write('org.roles') }),
  }
}
