import { DirectoryError } from '../validators/organization.js'
import { lookup } from './hierarchy.js'

export const memberships = {
  add(draft, { id, account }) {
    const org = lookup(draft.organizations, id)
    if (org.members.includes(account)) throw new DirectoryError(409, 'conflict')
    org.members.push(account)
  },
  remove(draft, { id, account }) {
    const org = lookup(draft.organizations, id)
    if (!org.members.includes(account)) throw new DirectoryError(409, 'conflict')
    org.members = org.members.filter(member => member !== account)
  },
  removeAll(draft, { account }) {
    for (const org of draft.organizations) {
      if (org.members.includes(account)) memberships.remove(draft, { id: org.id, account })
    }
  },
}

// Access checks run synchronously and frequently. Index by account only after
// the corresponding snapshot has been durably committed.
export function project(state) {
  const byAccount = new Map()
  for (const row of state.organizations) {
    for (const member of row.members) {
      if (!byAccount.has(member)) byAccount.set(member, [])
      byAccount.get(member).push(row.id)
    }
  }
  return {
    snapshot: () => ({
      revision: state.revision,
      organizations: state.organizations.map(({ id, name, parentId }) => parentId ? { id, name, parentId } : { id, name }),
    }),
    forUser(accountId) {
      return { organizations: [...(byAccount.get(accountId) ?? [])] }
    },
  }
}
