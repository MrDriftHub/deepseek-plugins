import { AccessError, find, requireAllowed as check } from '../../contracts/management.js'
import { recordMember } from '../services/assignments.js'

export function changeAccount({ policy: p, accounts, directory, stage }, input) {
  const user = find(accounts, input.id)
  const operation = input.action.split('.')[1]
  check(p.accountActions(user).includes(operation))
  if (user.version !== input.version) throw new AccessError(409, 'conflict')
  if (operation === 'approve') {
    for (const id of input.organizations) {
      const org = find(directory.organizations, id)
      check(p.editMember(org, user, 'accounts.members'))
    }
    for (const org of directory.organizations) {
      const include = input.organizations.includes(org.id)
      if (org.members.includes(user.id) === include) continue
      if (!include) check(p.editMember(org, user, 'accounts.members'))
      stage('memberships', include ? 'add' : 'remove', { id: org.id, account: user.id })
      recordMember(p, org, user.id, include ? 'accounts.members.approve' : null)
    }
  }
  if (operation === 'cancel') {
    stage('memberships', 'removeAll', { account: user.id })
    for (const org of directory.organizations) {
      recordMember(p, org, user.id, null)
    }
  }
  return { operation, id: user.id, version: user.version }
}
