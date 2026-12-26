import { installMissing } from './schema.js'
import { createHash } from 'node:crypto'

// Receipt lifetime follows the counters it protects, not the audit log.
// Store only fixed-size fingerprints, never a second copy of the event.
const receipts = db => db.source.table('monitoring_receipts')
const fingerprint = parts => createHash('sha256').update(JSON.stringify(parts)).digest()

export async function prepareReceipts(client, db) {
  const table=receipts(db)
  await installMissing(client,{
    [table]: `CREATE TABLE IF NOT EXISTS ${table} (
      scope uuid NOT NULL, receipt bytea NOT NULL, day_no integer NOT NULL,
      PRIMARY KEY (scope,receipt)
    )`,
    [db.source.table('monitoring_receipt_cleanup')]:
      `CREATE INDEX IF NOT EXISTS monitoring_receipt_cleanup ON ${table} (scope,day_no)`,
  })
}

// NULL means a replay. A new observation may still have the same cause as
// another layer of the call chain. Count its invocation but not another fault.
export async function claim(client, db, {owner, day, category, eventId, causeId}) {
  if (!eventId && !causeId) return Boolean(category)
  const event = eventId && fingerprint(['event',eventId])
  const cause = category && (causeId || eventId) && fingerprint(['cause',owner,causeId || eventId])
  const {rows:[result]} = await client.query(`WITH seen AS (
    INSERT INTO ${receipts(db)} (scope,receipt,day_no)
      SELECT $1,$2::bytea,$3 WHERE $2 IS NOT NULL
      ON CONFLICT DO NOTHING RETURNING receipt
  ), first_fault AS (
    INSERT INTO ${receipts(db)} (scope,receipt,day_no)
      SELECT $1,$4::bytea,$3 WHERE $4 IS NOT NULL AND ($2 IS NULL OR EXISTS (SELECT FROM seen))
      ON CONFLICT DO NOTHING RETURNING receipt
  )
  SELECT $2 IS NOT NULL AND NOT EXISTS (SELECT FROM seen) AS replay,
    EXISTS (SELECT FROM first_fault) AS fault`, [db.scope,event||null,day,cause||null])
  return result.replay ? null : result.fault
}

export async function pruneReceipts(client, db, cutoff) {
  await client.query(`DELETE FROM ${receipts(db)} WHERE scope=$1 AND day_no<=$2`,[db.scope,cutoff])
}
