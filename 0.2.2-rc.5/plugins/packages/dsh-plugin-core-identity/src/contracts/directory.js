export const permissions = {
  id: 'identity', label: '组织', children: [{ id: 'org', label: '组织', type: 'page' }],
}

export const changes = {
  organizations: 'identity/organizations-changed',
  memberships: 'identity/memberships-changed',
}
