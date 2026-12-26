import { AuthError } from '../../contracts/identity.js'

/** Resource fencing begins before audit delivery. Both run even if one fails synchronously. */
export async function publishAccountChange(
  notify: () => void | Promise<void>, audit: () => void | Promise<void>,
): Promise<void> {
  const results = await Promise.allSettled([Promise.resolve().then(notify), Promise.resolve().then(audit)])
  if (results.some(result => result.status === 'rejected')) throw new AuthError('AUTH_UNAVAILABLE', 503)
}
