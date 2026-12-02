/** Account fencing cannot be skipped by an audit failure or a failed resource drain. */
import { randomUUID } from 'node:crypto'
import type { KvUnit } from '@deepseek-ai/dsh-storage'
import { AuthError, type AuthAccountChange } from './types.js'

/** Start resource fencing first, then require both audit and listener settlement. */
export async function publishAccountChange(
  change: AuthAccountChange, audit: Pick<KvUnit, 'putRecord'>,
  notify: (change: AuthAccountChange) => void | Promise<void>,
): Promise<void> {
  let notified: Promise<void>
  try { notified = Promise.resolve(notify(change)) }
  catch (error) { notified = Promise.reject(error) }
  const stored = Promise.resolve().then(() => audit.putRecord('events', randomUUID(), { ...change, at: Date.now() }))
  const results = await Promise.allSettled([notified, stored])
  if (results.some(result => result.status === 'rejected')) throw new AuthError('AUTH_UNAVAILABLE', 503)
}
