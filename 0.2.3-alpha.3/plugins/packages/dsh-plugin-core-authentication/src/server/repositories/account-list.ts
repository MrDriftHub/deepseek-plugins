import { AuthError, type AuthAccountListOptions, type AuthAccountList, type AuthAccountState } from '../../contracts/identity.js'
import { accountState, managedAccount, type UserRecord } from './records.js'

export function accountList(users: Iterable<UserRecord>, deploymentId: string | undefined, options: AuthAccountListOptions): AuthAccountList {
  const { search = '', state = 'all', role = 'all', page = 1, pageSize = 20 } = options
  if (typeof search !== 'string' || search.length > 256
    || !['all', 'pending', 'available', 'rejected', 'disabled'].includes(state)
    || !['all', 'admin', 'member'].includes(role)
    || !Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100) throw new AuthError('INVALID_REQUEST', 400)
  const counts: Record<AuthAccountState, number> = { all: 0, pending: 0, available: 0, rejected: 0, disabled: 0 }
  const query = search.trim().toLowerCase()
  const matches: UserRecord[] = []
  for (const user of users) {
    if (user.id === deploymentId) continue
    const current = accountState(user)
    counts.all++
    counts[current]++
    if ((state === 'all' || state === current) && (role === 'all' || role === user.role)
      && (!query || [user.id, user.username, user.displayName].some(value => value.toLowerCase().includes(query)))) matches.push(user)
  }
  matches.sort((a, b) => b.createdAt - a.createdAt || a.username.localeCompare(b.username) || a.id.localeCompare(b.id))
  return { items: matches.slice((page - 1) * pageSize, page * pageSize).map(managedAccount), total: matches.length, page, pageSize, counts }
}
