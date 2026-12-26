import { createHash } from 'node:crypto'
import type { Client } from 'pg'
import { isPostgresDisconnect, PostgresRecoveryError } from '../database/postgres-recovery.js'
import { SessionAlreadyOwnedError, SessionOwnershipLostError } from '@deepseek-ai/dsh-session-persistence'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { PostgresDatabase } from '../database/index.js'

/** A dedicated PostgreSQL connection owns exactly one session advisory lock. */
export class SessionWriteLease {
  private lost = false
  private releasePromise: Promise<void> | undefined

  private constructor(readonly client: Client, private readonly id: SessionId) {
    client.on('error', () => { this.lost = true })
    client.on('end', () => { this.lost = true })
  }

  static async acquire(database: PostgresDatabase, id: SessionId): Promise<SessionWriteLease> {
    const client = await database.createSessionClient()
    const lease = new SessionWriteLease(client, id)
    const key = createHash('sha256')
      .update(JSON.stringify([database.table('sessions'), database.namespace, id]))
      .digest().readBigInt64BE(0).toString()
    try {
      const result = await client.query<{ held: boolean }>('SELECT pg_try_advisory_lock($1::bigint) AS held', [key])
      if (result.rows[0]?.held !== true) throw new SessionAlreadyOwnedError(id)
      lease.assertOwned()
      return lease
    } catch (error) {
      const disconnected = !lease.active || isPostgresDisconnect(error)
      await lease.release().catch(() => {})
      if (disconnected) throw new PostgresRecoveryError('DATABASE_UNAVAILABLE', { cause: error })
      throw error
    }
  }

  assertOwned(): void {
    if (this.lost || this.releasePromise) throw new SessionOwnershipLostError(this.id)
  }

  markLost(): void { this.lost = true }
  get active(): boolean { return !this.lost && !this.releasePromise }

  /** Closing the dedicated connection releases the lock even after a failed transaction. */
  release(): Promise<void> {
    return this.releasePromise ??= this.client.end()
  }
}
