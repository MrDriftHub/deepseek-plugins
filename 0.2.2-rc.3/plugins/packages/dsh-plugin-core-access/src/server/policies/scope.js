// An account can exercise the same key under independent scopes. Never flatten
// those scopes into a single "best" grant, even when their keys are identical.
export const at = scope => ({ scope })
export function hierarchy(organizations) {
  const parents = new Map(organizations.map(row => [row.id, row.parentId]))
  function covers(source, target) {
    if (!source.scope) return true
    if (!target.scope || !parents.has(target.scope)) return false
    for (let id = target.scope; id; id = parents.get(id)) if (id === source.scope) return true
    return false
  }
  return covers
}

export const territory = ({ organization }) => at(organization)

export function resolveAuthority({ roles, assignments }, directory, catalog, live) {
  const covers = hierarchy(directory.organizations)
  const organizations = new Map(directory.organizations.map(row => [row.id, row]))
  const definitions = new Map(roles.map(role => [role.id, role]))
  const homes = new Map()
  for (const row of directory.organizations) for (const id of row.members) {
    if (!homes.has(id)) homes.set(id, [])
    homes.get(id).push(row.id)
  }
  const sources = new Map()
  const active = new Map()
  function enabled(user) {
    if (!active.has(user)) active.set(user, live(user))
    return active.get(user)
  }
  const entries = user => sources.get(user) ?? []
  const has = (user, key, scope, grant = false) => entries(user).some(entry =>
    (grant ? entry.give : entry.use).has(key) && (!scope || covers(entry.scope, scope)))
  const memberIn = (user, key, target) => (homes.get(target) ?? [null]).every(org => has(user, key, at(org)))
  const may = (issuer, action, key, scope) => issuer == null ||
    (has(issuer, action, scope) && has(issuer, key, scope, true))

  // Start with no grants. Only a path rooted in deployment authority can
  // introduce a key. A delegation cycle cannot sustain itself after revocation.
  const edges = []
  for (const assignment of assignments) {
    const org = organizations.get(assignment.organization)
    const role = definitions.get(assignment.role)
    if (!org || !role) continue
    const scope = territory(assignment)
    // The scope covers the subtree. Only direct members receive this role.
    for (const user of org.members) {
      if (!enabled(user)) continue
      const edge = { user, role, scope, by: assignment.by, added: assignment.addedBy[user],
        use: new Set(), give: new Set() }
      if (!sources.has(user)) sources.set(user, [])
      sources.get(user).push(edge)
      edges.push(edge)
    }
  }
  let changed
  do {
    changed = false
    for (const edge of edges) {
      const { role, scope, by, added, user, use, give } = edge
      if (by && !memberIn(by, 'roles.view', user)) continue
      const membershipPage = added?.action === 'identity.org.add' ? 'identity.org' : 'accounts.members'
      if (added && !memberIn(added.actor, membershipPage, user)) continue
      const usable = new Set(role.permissions.filter(key =>
        may(role.authors[key], 'roles.view', key, scope)
        && may(by, 'roles.view', key, scope)
        && may(added?.actor, membershipPage, key, scope)))
      for (const key of catalog.effective(usable)) {
        if (use.has(key)) continue
        use.add(key)
        if (role.delegable.includes(key)) give.add(key)
        changed = true
      }
    }
  } while (changed)
  // A move can change a manager's reach without changing any permission keys.
  // Cache each distinct territory only for the lifetime of this graph.
  const territories = new Map()
  function territoryOf(scope) {
    if (!territories.has(scope.scope)) {
      territories.set(scope.scope, [...organizations.keys()].filter(id => covers(scope, at(id))).sort())
    }
    return territories.get(scope.scope)
  }
  return { covers, has, homes, entries, memberIn, organizations, territoryOf }
}
