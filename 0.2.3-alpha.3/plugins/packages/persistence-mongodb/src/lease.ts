import { createHash, randomUUID } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import type { ClientSession } from 'mongodb'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { SessionAlreadyOwnedError, SessionOwnershipLostError } from '@deepseek-ai/dsh-session-persistence'
import type { MongoDatabase } from './database.js'

interface LeaseDocument { _id: string; namespace: string; owner: string | null; expiresAt: Date; fence?: string }
export class LeaseUnavailableError extends Error {}

/** A renewable, server-clock lease. Every write transaction also writes its fencing document. */
export class MongoLease {
  private readonly owner = randomUUID()
  private deadline = 0
  private lost = false
  private timer?: ReturnType<typeof setTimeout>
  private renewing?: Promise<void>
  private releasing?: Promise<void>

  private constructor(private readonly database: MongoDatabase, readonly key: string, private readonly failed: () => void) {}

  static async acquire(database: MongoDatabase, purpose: string, failed: () => void): Promise<MongoLease> {
    const key = createHash('sha256').update(JSON.stringify([database.namespace, purpose])).digest('hex')
    const lease = new MongoLease(database, key, failed)
    const collection = database.collection<LeaseDocument>('_dsh_leases')
    try {
      await collection.updateOne({_id:key}, {$setOnInsert:{namespace:database.namespace,owner:null,expiresAt:new Date(0)}}, {upsert:true})
    } catch (error) {
      if (!isDuplicate(error)) throw error
    }
    const started = performance.now()
    const acquired = await collection.findOneAndUpdate(
      {_id:key,$expr:{$lte:['$expiresAt','$$NOW']}},
      [{$set:{owner:lease.owner,expiresAt:lease.expiry(database)}}],
      {returnDocument:'after'},
    )
    if (!acquired) throw new LeaseUnavailableError('This persistence resource is already owned by another Host or handle.')
    lease.deadline = started + database.leaseDurationMs
    lease.schedule()
    return lease
  }

  assertOwned(): void {
    if (this.lost || this.releasing || performance.now() >= this.deadline) {
      this.markLost()
      throw new LeaseUnavailableError('MongoDB persistence lease was lost; reopen the provider before writing.')
    }
  }

  async fence(session: ClientSession): Promise<void> {
    this.assertOwned()
    const result = await this.database.collection<LeaseDocument>('_dsh_leases').updateOne(
      {_id:this.key,owner:this.owner,$expr:{$gt:['$expiresAt','$$NOW']}},
      [{$set:{fence:randomUUID(),expiresAt:this.expiry(this.database)}}],
      {session},
    )
    if (result.matchedCount !== 1) { this.markLost(); this.assertOwned() }
  }

  markLost(): void {
    if (this.lost) return
    this.lost = true
    if (this.timer) clearTimeout(this.timer)
    this.failed()
  }

  release(): Promise<void> {
    return this.releasing ??= (async () => {
      if (this.timer) clearTimeout(this.timer)
      await this.renewing?.catch(() => {})
      await this.database.rawCollection<LeaseDocument>('_dsh_leases').updateOne(
        {_id:this.key,owner:this.owner}, {$set:{owner:null,expiresAt:new Date(0)}},
      )
    })()
  }

  private expiry(database: MongoDatabase) { return {$dateAdd:{startDate:'$$NOW',unit:'millisecond',amount:database.leaseDurationMs}} }

  private schedule(): void {
    if (this.lost || this.releasing) return
    this.timer = setTimeout(() => {
      this.renewing = this.renew().catch(() => { this.markLost() }).finally(() => {
        this.renewing = undefined
        this.schedule()
      })
    }, Math.floor(this.database.leaseDurationMs / 3))
    this.timer.unref()
  }

  private async renew(): Promise<void> {
    this.assertOwned()
    const started = performance.now()
    const result = await this.database.collection<LeaseDocument>('_dsh_leases').updateOne(
      {_id:this.key,owner:this.owner,$expr:{$gt:['$expiresAt','$$NOW']}},
      [{$set:{expiresAt:this.expiry(this.database)}}],
    )
    if (result.matchedCount !== 1) { this.markLost(); return }
    this.deadline = started + this.database.leaseDurationMs
  }
}

export class MongoSessionLease {
  private constructor(private readonly lease: MongoLease, private readonly id: SessionId) {}
  static async acquire(database: MongoDatabase, id: SessionId): Promise<MongoSessionLease> {
    try { return new MongoSessionLease(await MongoLease.acquire(database, `session:${JSON.stringify(id)}`, () => {}), id) }
    catch (error) { if (error instanceof LeaseUnavailableError) throw new SessionAlreadyOwnedError(id); throw error }
  }
  assertOwned(): void { try { this.lease.assertOwned() } catch { throw new SessionOwnershipLostError(this.id) } }
  async fence(session: ClientSession): Promise<void> { this.assertOwned(); try { await this.lease.fence(session) } catch (error) { this.assertOwned(); throw error } }
  markLost(): void { this.lease.markLost() }
  release(): Promise<void> { return this.lease.release() }
}

function isDuplicate(error: unknown): boolean { return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000 }
