import { createHash } from 'node:crypto'
import { EnvironmentError } from './types.js'

const ACCOUNT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const ACCOUNT_USERNAME = /^[a-z0-9][a-z0-9_.-]{2,63}$/

/** Reject anything that is not a canonical DSH account id. */
export function assertAccountId(accountId: string): string {
  if (!ACCOUNT_ID.test(accountId)) throw new EnvironmentError('INVALID_ACCOUNT', 'Environment requires a canonical account id')
  return accountId
}

/** A canonical public login name is one safe home-directory component. */
export function assertAccountUsername(username: string): string {
  if (typeof username !== 'string' || !ACCOUNT_USERNAME.test(username)) {
    throw new EnvironmentError('INVALID_ACCOUNT_USERNAME', 'Environment requires a canonical login account name')
  }
  return username
}

/** Stable non-root Unix name for a member, including a promoted platform administrator. */
export function usernameFor(accountId: string): string {
  const digest = createHash('sha256').update('dsh-environment\0' + assertAccountId(accountId)).digest('hex')
  return 'u_' + digest.slice(0, 12)
}
