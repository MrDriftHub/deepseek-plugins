import type { PostgresDatabase } from '../database/index.js'
import type { DocumentStore, StoredDocument } from '../contracts/chat.js'
import { checkStoredVersion } from '../kv/unit.js'
import { settingsUnit, type Setting } from './unit.js'

/** Versioned configuration uses the same KV metadata, row lock and JSON representation as KvUnit. */
export function documentStore(db: PostgresDatabase, name: Setting): DocumentStore {
  const { prepare, check, ids, descriptor, units } = settingsUnit(db, name)
  const globals = db.table('kv_globals')
  const store: DocumentStore = {
    async read() {
      await prepare()
      return db.read(async pool => {
        const { rows } = await pool.query<{ version: string; value: string | null }>(
          `SELECT u.version::text, g.value FROM ${units} u
            LEFT JOIN ${globals} g ON g.namespace=u.namespace AND g.unit=u.name
            WHERE u.namespace=$1 AND u.name=$2`, ids)
        if (!rows[0]) throw new Error('Missing KV metadata')
        checkStoredVersion(descriptor, rows[0].version)
        return rows[0].value === null ? undefined : parse(rows[0].value)
      })
    },
    async save(expected, next, authorize) {
      if (!next.revision || next.revision === 'default' || next.revision === expected)
        throw new TypeError('A new document revision is required')
      const value = JSON.stringify({ revision: next.revision, value: next.value })
      parse(value)
      await prepare()
      return db.transaction(async client => {
        authorize()
        await check(client, true)
        const { rows } = await client.query<{ value: string }>(
          `SELECT value FROM ${globals} WHERE namespace=$1 AND unit=$2`, ids)
        if ((rows[0] ? parse(rows[0].value).revision : 'default') !== expected) return false
        await client.query(`INSERT INTO ${globals} (namespace,unit,value) VALUES ($1,$2,$3)
          ON CONFLICT (namespace,unit) DO UPDATE SET value=EXCLUDED.value`, [...ids, value])
        authorize()
        return true
      })
    },
  }
  return Object.freeze(store)
}

function parse(raw: string): StoredDocument {
  const doc = JSON.parse(raw)
  if (typeof doc?.revision !== 'string' || !doc.revision || doc.revision === 'default' || !Object.hasOwn(doc, 'value'))
    throw new Error('Invalid settings document')
  return doc
}
