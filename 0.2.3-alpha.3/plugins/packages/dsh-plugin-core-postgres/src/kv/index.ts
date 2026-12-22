import type { Context } from '@deepseek-ai/cordis'
import { StorageError, UNIT_NAME_RE, storageBackendServiceKey } from '@deepseek-ai/dsh-storage'
import type { KvFacet, KvUnit, KvUnitDescriptor, StorageBackend } from '@deepseek-ai/dsh-storage'
import type { PoolClient } from 'pg'
import { isPostgresDisconnect, PostgresRecoveryError } from '../database/postgres-recovery.js'
import type { PostgresDatabase } from '../database/index.js'
import { initializeStorageTables } from './schema.js'
import { checkStoredVersion, PostgresKvUnit } from './unit.js'

export const name = 'storage-postgres'
export const inject = ['storage', 'postgresPersistence']

/** PostgreSQL KV provider. The shared database service owns its pool lifetime. */
export class PostgresStorageBackend implements StorageBackend {
  readonly kv: KvFacet = { open: descriptor => this.openUnit(descriptor) }
  readonly ready: Promise<void>
  private readonly units = new Map<string, Promise<PostgresKvUnit>>()
  private closing: Promise<void> | undefined

  constructor(private readonly database: PostgresDatabase) {
    this.ready = initializeStorageTables(database)
    void this.ready.catch(() => {})
  }

  close(): Promise<void> {
    this.closing ??= this.finishClose()
    return this.closing
  }

  private openUnit(descriptor: KvUnitDescriptor): Promise<KvUnit> {
    try {
      if (this.closing !== undefined) throw new StorageError('closed', 'PostgreSQL storage backend is closed')
      if (!UNIT_NAME_RE.test(descriptor.name)) throw new Error('Invalid KV unit name')
      for (const table of descriptor.tables) if (!UNIT_NAME_RE.test(table)) throw new Error('Invalid KV table name')
      if (!Number.isSafeInteger(descriptor.version) || descriptor.version < 0) throw new Error('KV version must be a nonnegative safe integer')
      if (this.units.has(descriptor.name)) throw new Error(`KV unit '${descriptor.name}' is already open`)
      const pending = this.materialize(descriptor)
      this.units.set(descriptor.name, pending)
      void pending.catch(() => { this.units.delete(descriptor.name) })
      return pending
    } catch (error) {
      return Promise.reject(error)
    }
  }

  private async materialize(descriptor: KvUnitDescriptor): Promise<PostgresKvUnit> {
    await this.ready
    if (this.closing !== undefined) throw new StorageError('closed', 'PostgreSQL storage backend is closed')
    await this.transaction(async client => {
      await client.query(
        `INSERT INTO ${this.database.table('kv_units')} (namespace, name, version) VALUES ($1, $2, $3)
         ON CONFLICT (namespace, name) DO NOTHING`,
        [this.database.namespace, descriptor.name, descriptor.version],
      )
      const result = await client.query<{ version: string }>(
        `SELECT version::text FROM ${this.database.table('kv_units')} WHERE namespace = $1 AND name = $2 FOR SHARE`,
        [this.database.namespace, descriptor.name],
      )
      const row = result.rows[0]
      if (!row) throw new StorageError('malformed-medium', 'KV unit metadata is missing after creation')
      checkStoredVersion(descriptor, row.version)
    })
    if (this.closing !== undefined) throw new StorageError('closed', 'PostgreSQL storage backend is closed')
    return new PostgresKvUnit(
      this.database, descriptor,
      (operation, readOnly) => this.transaction(operation, readOnly),
      () => { this.units.delete(descriptor.name) },
    )
  }

  private async transaction<T>(operation: (client: PoolClient) => Promise<T>, readOnly = false): Promise<T> {
    if (readOnly) return this.database.read(async pool => this.transact(await pool.connect(), operation, true))
    let client: PoolClient
    try { client = await (await this.database.ownedPool()).connect() }
    catch (error) {
      if (isPostgresDisconnect(error)) throw new PostgresRecoveryError('DATABASE_UNAVAILABLE', { cause: error })
      throw error
    }
    return this.transact(client, operation, false)
  }

  private async transact<T>(client: PoolClient, operation: (client: PoolClient) => Promise<T>, readOnly: boolean): Promise<T> {
    let began = false
    let commitAttempted = false
    let discard = false
    const onError = () => { discard = true }
    client.on('error', onError)
    try {
      await client.query(readOnly ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN')
      began = true
      if (!readOnly) await this.database.guardWrite(client)
      const result = await operation(client)
      commitAttempted = true
      await client.query('COMMIT')
      began = false
      return result
    } catch (error) {
      if (began) {
        try { await client.query('ROLLBACK') }
        catch { discard = true }
      } else discard = true
      if (isPostgresDisconnect(error)) discard = true
      if (!readOnly && commitAttempted) {
        discard = true
        throw new PostgresRecoveryError('WRITE_OUTCOME_UNKNOWN', { cause: error })
      }
      // A transaction disconnected before COMMIT cannot become durable.
      if (!readOnly && isPostgresDisconnect(error)) throw new PostgresRecoveryError('DATABASE_UNAVAILABLE', { cause: error })
      throw error
    } finally {
      client.off('error', onError)
      client.release(discard)
    }
  }

  private async finishClose(): Promise<void> {
    await Promise.allSettled([...this.units.values()].map(async pending => (await pending).close()))
    await this.ready.catch(() => {})
  }
}

/** Register the backend through Cordis lifecycle effects; database connection stays separately owned. */
export function apply(ctx: Context): void {
  const backend = new PostgresStorageBackend(ctx.postgresPersistence)
  // The host also receives a facade. TS private fields remain accessible in JS.
  const kv: KvFacet = {
    async open(descriptor) {
      const unit = await backend.kv.open({ ...descriptor, tables: [...descriptor.tables] })
      return Object.freeze({
        loadAll: unit.loadAll.bind(unit), setGlobal: unit.setGlobal.bind(unit),
        putRecord: unit.putRecord.bind(unit), deleteRecord: unit.deleteRecord.bind(unit),
        deleteRecords: unit.deleteRecords.bind(unit), close: unit.close.bind(unit),
      })
    },
  }
  const host = Object.freeze({ kv: Object.freeze(kv), close: () => backend.close() })
  ctx.effect(() => {
    const unregister = ctx.storage.backend.register('postgres', host)
    const unregisterDrain = ctx.postgresPersistence.registerDrain(() => backend.close())
    return async () => {
      unregister()
      try { await backend.close() } finally { unregisterDrain() }
    }
  }, 'storage-postgres.registerBackend')
  ctx.provide(storageBackendServiceKey('postgres'), host)
}
