import { randomUUID } from 'node:crypto'
import { settingsUnit } from '../settings/unit.js'
import { settingsRecords } from '../settings/records.js'
import { Database } from './database.js'
import { repository } from './repository.js'

export const name = 'monitoring-persistence-postgres'
export const inject = ['postgresPersistence']

/** @returns {import('../contracts/monitoring.js').MonitoringPersistenceV1} */
export function createMonitoringPersistence(source) {
  const connection = settingsUnit(source, 'dsh_monitoring_scope')
  const settings = settingsRecords(source, 'dsh_monitoring_settings')
  async function resolveScope() {
    await connection.prepare()
    return source.transaction(async client => {
      await connection.check(client, true)
      const table = source.table('kv_globals')
      const {rows} = await client.query(`SELECT value FROM ${table} WHERE namespace=$1 AND unit=$2`, connection.ids)
      if (rows[0]) {
        const {space} = JSON.parse(rows[0].value)
        if (!space || typeof space !== 'string') throw new Error('Invalid monitoring scope')
        return space
      }
      const space = randomUUID()
      await client.query(`INSERT INTO ${table} (namespace,unit,value) VALUES ($1,$2,$3)`,
        [...connection.ids, JSON.stringify({space})])
      return space
    })
  }
  return Object.freeze({
    version: 1,
    async open() {
      const db = new Database(source, await resolveScope())
      db.settings = settings
      await settings.prepare()
      await db.prepare()
      return repository(db)
    },
  })
}

export function apply(ctx) {
  ctx.provide('persistence.monitoring', createMonitoringPersistence(ctx.get('postgresPersistence')))
}
