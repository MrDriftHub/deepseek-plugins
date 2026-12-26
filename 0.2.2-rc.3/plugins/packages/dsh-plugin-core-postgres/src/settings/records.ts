import { createHash } from 'node:crypto'
import type { PoolClient } from 'pg'
import type { PostgresDatabase } from '../database/index.js'
import { settingsUnit, type Setting } from './unit.js'

/** Same encoded keys as PostgresKvUnit, using the enclosing business transaction. */
export function settingsRecords(db: PostgresDatabase, unit: Setting) {
  const { prepare, check, ids } = settingsUnit(db, unit)
  const records = db.table('kv_records')
  function address(table: string, id: string) {
    const key = JSON.stringify(id)
    return [...ids, table, createHash('sha256').update(key).digest('hex'), key]
  }
  const match = 'namespace=$1 AND unit=$2 AND table_name=$3 AND key_hash=$4 AND key=$5'
  return {
    prepare, check,
    async read(client: PoolClient, table: string, id: string): Promise<unknown> {
      const { rows } = await client.query<{value: string}>(`SELECT value FROM ${records} WHERE ${match}`, address(table, id))
      if (rows[0]) return JSON.parse(rows[0].value)
    },
    async write(client: PoolClient, table: string, id: string, value: unknown) {
      const result = await client.query(`INSERT INTO ${records} AS r (namespace,unit,table_name,key_hash,key,value)
        VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (namespace,unit,table_name,key_hash)
        DO UPDATE SET value=EXCLUDED.value WHERE r.key=EXCLUDED.key`, [...address(table, id), JSON.stringify(value)])
      if (result.rowCount !== 1) throw new Error('KV record key mismatch')
    },
    async remove(client: PoolClient, table: string, id: string) {
      await client.query(`DELETE FROM ${records} WHERE ${match}`, address(table, id))
    },
  }
}
