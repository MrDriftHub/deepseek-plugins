import type { PoolClient } from 'pg'
import type { PostgresDatabase } from '../database/index.js'

/** Create only the KV backend's tables; the connection service owns the schema. */
export async function initializeStorageTables(database: PostgresDatabase): Promise<void> {
  await database.transaction(async client => {
    // Both applications share these physical tables, even with separate namespaces.
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `${database.table('kv_units')}:schema:1`,
    ])
    await createStorageTables(client, database)
  })
}

async function createStorageTables(client: PoolClient, database: PostgresDatabase): Promise<void> {
  const units = database.table('kv_units')
  await client.query(`CREATE TABLE IF NOT EXISTS ${units} (
    namespace TEXT NOT NULL,
    name TEXT NOT NULL,
    version BIGINT NOT NULL CHECK (version >= 0),
    PRIMARY KEY (namespace, name)
  )`)
  await client.query(`CREATE TABLE IF NOT EXISTS ${database.table('kv_records')} (
    namespace TEXT NOT NULL,
    unit TEXT NOT NULL,
    table_name TEXT NOT NULL,
    key_hash TEXT NOT NULL,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    PRIMARY KEY (namespace, unit, table_name, key_hash),
    FOREIGN KEY (namespace, unit) REFERENCES ${units} (namespace, name) ON DELETE CASCADE
  )`)
  await client.query(`CREATE TABLE IF NOT EXISTS ${database.table('kv_globals')} (
    namespace TEXT NOT NULL,
    unit TEXT NOT NULL,
    value TEXT NOT NULL,
    PRIMARY KEY (namespace, unit),
    FOREIGN KEY (namespace, unit) REFERENCES ${units} (namespace, name) ON DELETE CASCADE
  )`)
}
