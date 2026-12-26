import { StorageError } from '@deepseek-ai/dsh-storage'
import type { KvUnit, KvUnitDescriptor } from '@deepseek-ai/dsh-storage'
import type { PoolClient } from 'pg'
import { createHash } from 'node:crypto'
import type { PostgresDatabase } from '../database/index.js'

export type KvTransaction = <T>(operation: (client: PoolClient) => Promise<T>, readOnly?: boolean) => Promise<T>

/** Validate an on-disk stamp every time a snapshot or mutation crosses the boundary. */
export function checkStoredVersion(descriptor: KvUnitDescriptor, stored: string): void {
  const version = Number(stored)
  if (!Number.isSafeInteger(version) || version < 0) {
    throw new StorageError('malformed-medium', `KV unit '${descriptor.name}' has an invalid version stamp`)
  }
  if (version !== descriptor.version && !descriptor.compatibleVersions?.includes(version)) {
    throw new StorageError(
      'version-mismatch',
      `KV unit '${descriptor.name}' has version ${version}, incompatible with requested version ${descriptor.version}`,
    )
  }
}

/** One opened unit. Values and opaque keys retain the exact JSON representation. */
export class PostgresKvUnit implements KvUnit {
  private readonly operations = new Set<Promise<unknown>>()
  private closing: Promise<void> | undefined

  constructor(
    private readonly database: PostgresDatabase,
    private readonly descriptor: KvUnitDescriptor,
    private readonly transaction: KvTransaction,
    private readonly onClose: () => void,
  ) {}

  loadAll(): Promise<{ tables: Record<string, Record<string, unknown>>; global: unknown }> {
    return this.run(async () => this.transaction(async client => {
      await this.version(client, false)
      const tables: Record<string, Record<string, unknown>> = {}
      for (const table of this.descriptor.tables) tables[table] = Object.create(null) as Record<string, unknown>
      const records = await client.query<{ table_name: string; key_hash: string; key: string; value: string }>(
        `SELECT table_name, key_hash, key, value FROM ${this.database.table('kv_records')}
         WHERE namespace = $1 AND unit = $2 AND table_name = ANY($3::text[])`,
        [this.database.namespace, this.descriptor.name, this.descriptor.tables],
      )
      for (const record of records.rows) {
        if (this.hash(record.key) !== record.key_hash) {
          throw new StorageError('malformed-medium', `KV unit '${this.descriptor.name}' has an invalid key digest`)
        }
        const key = this.parse(record.key, 'record key')
        if (typeof key !== 'string') {
          throw new StorageError('malformed-medium', `KV unit '${this.descriptor.name}' has a non-string record key`)
        }
        const table = tables[record.table_name]
        if (table === undefined) throw new StorageError('malformed-medium', 'KV query returned an undeclared table')
        table[key] = this.parse(record.value, 'record value')
      }
      let global: unknown = null
      if (this.descriptor.hasGlobal) {
        const singleton = await client.query<{ value: string }>(
          `SELECT value FROM ${this.database.table('kv_globals')} WHERE namespace = $1 AND unit = $2`,
          [this.database.namespace, this.descriptor.name],
        )
        if (singleton.rows[0]) global = this.parse(singleton.rows[0].value, 'global slot')
      }
      return { tables, global }
    }, true))
  }

  putRecord(table: string, key: string, value: unknown): Promise<void> {
    return this.run(async () => {
      this.requireTable(table)
      const encodedKey = this.key(key)
      const text = this.serialize(value)
      await this.write(async client => {
        const result = await client.query(
          `INSERT INTO ${this.database.table('kv_records')} AS records (namespace, unit, table_name, key_hash, key, value)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (namespace, unit, table_name, key_hash) DO UPDATE SET value = EXCLUDED.value
           WHERE records.key = EXCLUDED.key`,
          [this.database.namespace, this.descriptor.name, table, this.hash(encodedKey), encodedKey, text],
        )
        if (result.rowCount === 0) throw new StorageError('malformed-medium', 'KV key digest collision or corrupt stored key')
        return result.rowCount ?? 0
      })
    })
  }

  deleteRecord(table: string, key: string): Promise<void> {
    return this.deleteRecords(table, [key])
  }

  deleteRecords(table: string, keys: readonly string[]): Promise<void> {
    return this.run(async () => {
      this.requireTable(table)
      const encoded = [...new Set(keys)].map(key => this.key(key))
      if (encoded.length === 0) return
      const hashes = encoded.map(key => this.hash(key))
      await this.write(async client => {
        const result = await client.query(
          `DELETE FROM ${this.database.table('kv_records')}
           WHERE namespace = $1 AND unit = $2 AND table_name = $3
             AND key_hash = ANY($4::text[]) AND key = ANY($5::text[])`,
          [this.database.namespace, this.descriptor.name, table, hashes, encoded],
        )
        return result.rowCount ?? 0
      })
    })
  }

  setGlobal(value: unknown): Promise<void> {
    return this.run(async () => {
      if (!this.descriptor.hasGlobal) throw new Error(`KV unit '${this.descriptor.name}' declared no global slot`)
      const text = this.serialize(value)
      await this.write(async client => {
        const result = await client.query(
          `INSERT INTO ${this.database.table('kv_globals')} (namespace, unit, value) VALUES ($1, $2, $3)
           ON CONFLICT (namespace, unit) DO UPDATE SET value = EXCLUDED.value`,
          [this.database.namespace, this.descriptor.name, text],
        )
        return result.rowCount ?? 0
      })
    })
  }

  close(): Promise<void> {
    this.closing ??= this.finishClose()
    return this.closing
  }

  private async finishClose(): Promise<void> {
    await Promise.allSettled([...this.operations])
    this.onClose()
  }

  private run<T>(operation: () => Promise<T>): Promise<T> {
    if (this.closing !== undefined) return Promise.reject(new StorageError('closed', `KV unit '${this.descriptor.name}' is closed`))
    let promise: Promise<T>
    try {
      promise = operation().catch(error => { throw error instanceof Error ? error : new Error(String(error)) })
    } catch (error) {
      return Promise.reject(error)
    }
    this.operations.add(promise)
    void promise.then(() => this.operations.delete(promise), () => this.operations.delete(promise))
    return promise
  }

  private async version(client: PoolClient, forUpdate: boolean): Promise<void> {
    const result = await client.query<{ version: string }>(
      `SELECT version::text FROM ${this.database.table('kv_units')}
       WHERE namespace = $1 AND name = $2${forUpdate ? ' FOR UPDATE' : ''}`,
      [this.database.namespace, this.descriptor.name],
    )
    const row = result.rows[0]
    if (!row) throw new StorageError('malformed-medium', `KV unit '${this.descriptor.name}' has lost its metadata`)
    checkStoredVersion(this.descriptor, row.version)
  }

  private write(operation: (client: PoolClient) => Promise<number>): Promise<void> {
    return this.transaction(async client => {
      await this.version(client, true)
      if (await operation(client) > 0) {
        await client.query(
          `UPDATE ${this.database.table('kv_units')} SET version = $3
           WHERE namespace = $1 AND name = $2 AND version <> $3`,
          [this.database.namespace, this.descriptor.name, this.descriptor.version],
        )
      }
    })
  }

  private requireTable(table: string): void {
    if (!this.descriptor.tables.includes(table)) throw new Error(`KV unit '${this.descriptor.name}' declared no table '${table}'`)
  }

  private key(key: string): string {
    if (this.descriptor.layout === 'per-record' && !/^[a-zA-Z0-9_-]+$/.test(key)) {
      throw new Error('Per-record keys must contain only letters, digits, underscores and hyphens')
    }
    // Encoded JSON strings represent NUL and lone surrogates that PostgreSQL TEXT cannot store literally.
    return JSON.stringify(key)
  }

  private serialize(value: unknown): string {
    const text = JSON.stringify(value)
    if (text === undefined) throw new TypeError('KV values must be JSON serializable')
    return text
  }

  private hash(encodedKey: string): string {
    return createHash('sha256').update(encodedKey).digest('hex')
  }

  private parse(text: string, location: string): unknown {
    try { return JSON.parse(text) }
    catch (cause) {
      throw new StorageError('malformed-medium', `KV unit '${this.descriptor.name}' has invalid JSON in ${location}`, { cause })
    }
  }
}
