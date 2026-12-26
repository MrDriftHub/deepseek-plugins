import type { Context } from '@deepseek-ai/cordis'
import type { PromptPersistence, PromptStore } from '../contracts/prompt.js'
import type { PostgresDatabase } from '../database/index.js'
import { initializeStorageTables } from '../kv/schema.js'

export const name = 'prompt-persistence-postgres'
export const inject = ['postgresPersistence']

function promptStore(db: PostgresDatabase, unit: string): PromptStore {
  const ids = [db.namespace, unit]
  const units = db.table('kv_units')
  const globals = db.table('kv_globals')
  const select = `SELECT value FROM ${globals} WHERE namespace=$1 AND unit=$2`
  const decode = (rows: { value: string }[]) => rows.length ? JSON.parse(rows[0].value) : undefined
  return Object.freeze<PromptStore>({
    async read() {
      return db.read(async pool => decode((await pool.query(select, ids)).rows))
    },
    async update(merge, authorize) {
      return db.transaction(async client => {
        authorize()
        // Lock the parent even when this is the first write and the value row is absent.
        await client.query(`INSERT INTO ${units} (namespace,name,version) VALUES ($1,$2,1)
          ON CONFLICT (namespace,name) DO NOTHING`, ids)
        await client.query(`SELECT 1 FROM ${units} WHERE namespace=$1 AND name=$2 FOR UPDATE`, ids)
        const value = merge(decode((await client.query(select, ids)).rows))
        await client.query(`INSERT INTO ${globals} (namespace,unit,value) VALUES ($1,$2,$3)
          ON CONFLICT (namespace,unit) DO UPDATE SET value=EXCLUDED.value`, [...ids, JSON.stringify(value)])
        authorize()
        return value
      })
    },
  })
}

export async function apply(ctx: Context) {
  const db = ctx.postgresPersistence
  await initializeStorageTables(db)
  ctx.provide('persistence.prompt', Object.freeze({
    ordinary: promptStore(db, 'dsh_prompt_ordinary'),
    workspace: promptStore(db, 'dsh_prompt_workspace'),
    optimization: promptStore(db, 'dsh_prompt_optimization'),
  } satisfies PromptPersistence))
}
