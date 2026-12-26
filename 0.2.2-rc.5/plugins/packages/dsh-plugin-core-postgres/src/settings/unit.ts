import type { PoolClient } from 'pg'
import type { PostgresDatabase } from '../database/index.js'
import { initializeStorageTables } from '../kv/schema.js'
import { checkStoredVersion } from '../kv/unit.js'

export type Setting = 'dsh_chat_policy'
  | 'dsh_monitoring_settings' | 'dsh_monitoring_scope'
  | 'dsh_rag_credentials' | 'dsh_auth_settings'
  | 'dsh_memory_compaction' | 'dsh_database_connections' | 'dsh_database_prompts'

const schemas = new WeakMap<PostgresDatabase, Promise<void>>()
function ensureSchema(db: PostgresDatabase) {
  let ready = schemas.get(db)
  if (!ready) {
    ready = initializeStorageTables(db).catch(error => { schemas.delete(db); throw error })
    schemas.set(db, ready)
  }
  return ready
}

// Only the provider chooses a unit. A business plugin never supplies a database name.
export function settingsUnit(db: PostgresDatabase, name: Setting) {
  const descriptor = { name, version: 1, tables: [], hasGlobal: true }
  const ids = [db.namespace, name]
  const units = db.table('kv_units')
  let ready: Promise<void> | undefined
  function prepare() {
    return ready ??= ensureSchema(db).then(() => db.transaction(async client => {
      await client.query(`INSERT INTO ${units} (namespace,name,version) VALUES ($1,$2,$3)
        ON CONFLICT (namespace,name) DO NOTHING`, [...ids, descriptor.version])
      await check(client)
    })).catch(error => { ready = undefined; throw error })
  }
  async function check(client: PoolClient, lock = false) {
    const stamp = await client.query<{version: string}>(
      `SELECT version::text FROM ${units} WHERE namespace=$1 AND name=$2${lock ? ' FOR UPDATE' : ''}`, ids)
    if (!stamp.rows[0]) throw new Error('Missing KV metadata')
    checkStoredVersion(descriptor, stamp.rows[0].version)
  }
  return { prepare, check, ids, descriptor, units }
}
