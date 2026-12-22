import { AuthError, type AuthAccountAction, type AuthRole } from '../../contracts/identity.js'
import type { UserRecord } from '../repositories/records.js'

export function transition(user: UserRecord, action: Exclude<AuthAccountAction, 'modify' | 'delete' | 'reset'>,
  role: AuthRole | undefined, now: number): UserRecord {
  if (!['approve', 'reject', 'enable', 'disable', 'role', 'authorize', 'revoke'].includes(action)
    || (action === 'role' ? role !== 'admin' && role !== 'member' : role !== undefined)) throw new AuthError('INVALID_REQUEST', 400)
  let next: UserRecord
  if (action === 'authorize') {
    if (user.approval === 'approved' && !user.disabled) throw new AuthError('INVALID_ACCOUNT_STATE', 409)
    next = { ...user, approval: 'approved', disabled: false, reviewedAt: now }
  } else if (action === 'approve' || action === 'reject') {
    if (user.approval !== 'pending' || user.disabled) throw new AuthError('INVALID_ACCOUNT_STATE', 409)
    next = { ...user, approval: action === 'approve' ? 'approved' : 'rejected', reviewedAt: now }
  } else {
    if (user.approval !== 'approved') throw new AuthError('INVALID_ACCOUNT_STATE', 409)
    if (action === 'role') {
      if (user.role === role) throw new AuthError('INVALID_ACCOUNT_STATE', 409)
      next = { ...user, role: role! }
    } else {
      const disabled = action === 'disable' || action === 'revoke'
      if (user.disabled === disabled) throw new AuthError('INVALID_ACCOUNT_STATE', 409)
      next = { ...user, disabled }
    }
  }
  return next
}
