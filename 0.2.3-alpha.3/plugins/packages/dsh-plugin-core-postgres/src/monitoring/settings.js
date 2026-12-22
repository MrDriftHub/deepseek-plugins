import { pruneReceipts } from './receipts.js'

// Rules, replacements and retention are a single, versioned settings snapshot per owner.
const key = (db, owner) => db.scope + '/' + owner
const read = (db, client, owner) => db.settings.read(client, 'owners', key(db, owner))

async function cleanup(db, client, {globalOwner, today, defaults}) {
  const saved = await read(db, client, globalOwner)
  for (const [name, field] of [['daily','roll'], ['activity','roll'], ['failures','keep']]) {
    const ttl = saved?.value[field] ?? defaults[field]
    if (!Number.isSafeInteger(ttl) || ttl <= 0) throw new Error('Invalid retention')
    if (name==='daily') await pruneReceipts(client,db,today-ttl)
    await client.query(`DELETE FROM ${db.tables[name]} WHERE scope=$1 AND day_no<=$2`, [db.scope, today-ttl])
  }
}

export async function loadSettings(db, owner) {
  const saved = await db.transaction(async client => {
    await db.settings.check(client)
    return read(db, client, owner)
  })
  if (saved) return { ...saved.value, revision: saved.revision }
}

export async function saveSettings(db, {owner, revision, next, retention}, authorized) {
  await db.transaction(async client => {
    if (!authorized()) throw new Error('Permission changed')
    await db.settings.check(client, true)
    const current = await read(db, client, owner)
    if ((current?.revision ?? 'initial') !== revision || !next.revision || revision === next.revision)
      throw new Error('Stale settings')
    await db.settings.write(client, 'owners', key(db, owner), next)
    if (retention) await cleanup(db, client, retention)
    if (!authorized()) throw new Error('Permission changed')
  })
}

export async function prune(db, retention, beforeMinute) {
  await db.transaction(async client => {
    await db.settings.check(client, true)
    await cleanup(db, client, retention)
    await client.query(`DELETE FROM ${db.tables.runtime} WHERE scope=$1 AND minute<=$2`, [db.scope, beforeMinute])
  })
}
