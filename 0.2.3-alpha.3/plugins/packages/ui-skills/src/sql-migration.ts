import { MarketError, object, skillId } from './contract.js'
import {
  binaryUnit,
  digest,
  isPackage,
  isStoredInstallation,
  normalizeInstallation,
  readBlob,
  type PackageRecord,
} from './store.js'
import {
  insertRelease,
  insertReceiptColumns,
  receiptParams,
  receiptValues,
  type BusinessDatabase,
  type MarketTables,
  type SqlConnection,
} from './sql-records.js'

function corrupt(reason: string): never {
  throw new Error('Skill migration: ' + reason)
}

/** The old per-record PG backend stores both key and value as JSON text. */
async function* legacyRows(client: SqlConnection, db: BusinessDatabase, unit: string, table: string) {
  const records = db.table('kv_records')
  let after = ''
  for (;;) {
    const { rows } = await client.query<{ key: string; key_hash: string; value: string }>(
      `SELECT key,key_hash,value FROM ${records}
      WHERE namespace=$1 AND unit=$2 AND table_name=$3 AND key_hash>$4 ORDER BY key_hash LIMIT 256`,
      [db.namespace, unit, table, after],
    )
    if (!rows.length) return
    for (const row of rows) {
      const key: unknown = JSON.parse(row.key)
      if (typeof key !== 'string' || digest(row.key) !== row.key_hash) corrupt('invalid legacy key in ' + unit)
      yield { key, value: JSON.parse(row.value) as unknown }
    }
    after = rows[rows.length - 1].key_hash
  }
}

async function legacyArtifact(
  client: SqlConnection,
  db: BusinessDatabase,
  release: PackageRecord,
  kind: 'archive' | 'icon',
) {
  const descriptor = release[kind]
  if (!descriptor) return
  const chunks: Record<string, unknown> = Object.create(null)
  for await (const { key, value } of legacyRows(client, db, binaryUnit(release, kind).name, 'chunks'))
    chunks[key] = value
  // Validate every chunk and the original total size and SHA-256 before transferring the bytes.
  return readBlob(chunks, descriptor)
}

async function createTables(client: SqlConnection, tables: MarketTables): Promise<void> {
  await client.query(`CREATE TABLE IF NOT EXISTS ${tables.packages} (
    namespace text NOT NULL, id uuid NOT NULL, publication_key text NOT NULL, name text NOT NULL,
    description text NOT NULL,filename text NOT NULL,publisher_id uuid NOT NULL,created_at bigint NOT NULL,
    removed_at bigint,archive_bytes bytea NOT NULL,archive_sha256 text NOT NULL,icon_bytes bytea,
    icon_sha256 text,icon_type text,install_count bigint NOT NULL DEFAULT 0 CHECK (install_count>=0),
    historical_uses bigint NOT NULL DEFAULT 0 CHECK (historical_uses>=0),
    PRIMARY KEY(namespace,id),UNIQUE(namespace,publication_key),
    CHECK ((icon_bytes IS NULL)=(icon_type IS NULL) AND (icon_bytes IS NULL)=(icon_sha256 IS NULL)))`)
  await client.query(`CREATE TABLE IF NOT EXISTS ${tables.installs} (
    namespace text NOT NULL,id uuid NOT NULL,skill_id uuid NOT NULL,user_id uuid NOT NULL,
    scope text NOT NULL CHECK (scope IN ('global','personal','project')),target_key text NOT NULL,target_hash text NOT NULL,
    name text NOT NULL,description text NOT NULL,project_id text,workspace_id text,directory text,
    relative_path text,when_to_use text,invocation jsonb NOT NULL,content_digest text NOT NULL,files jsonb,
    status text NOT NULL CHECK (status IN ('pending','installed','removed')),enabled boolean NOT NULL,
    created_at bigint NOT NULL,installed_at bigint,use_count bigint NOT NULL DEFAULT 0 CHECK (use_count>=0),
    PRIMARY KEY(namespace,id),FOREIGN KEY(namespace,skill_id) REFERENCES ${tables.packages}(namespace,id))`)
  await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS skill_installations_target ON ${tables.installs}(namespace,target_hash)
    WHERE status<>'removed' AND scope<>'global'`)
  await client.query(`CREATE INDEX IF NOT EXISTS skill_installations_account ON ${tables.installs}(namespace,user_id,name)
    WHERE status='installed'`)
  await client.query(`CREATE INDEX IF NOT EXISTS skill_installations_package ON ${tables.installs}(namespace,skill_id)`)
}

async function migrateCounts(client: SqlConnection, db: BusinessDatabase, tables: MarketTables): Promise<void> {
  // Download counts follow the previous store's 'ever installed' rule including removed receipts.
  await client.query(
    `UPDATE ${tables.packages} p SET install_count=s.n FROM (
    SELECT skill_id,count(*) AS n FROM ${tables.installs} WHERE namespace=$1 AND
    ((scope='global' AND status='installed') OR (scope<>'global' AND installed_at IS NOT NULL))
    GROUP BY skill_id) s WHERE p.namespace=$1 AND p.id=s.skill_id`,
    [tables.namespace],
  )
  const personal = new Map<string, { installation: string; user: string; skill: string; n: number }>()
  const historical = new Map<string, number>()
  let used = 0
  async function flush() {
    if (personal.size) {
      const result = await client.query(
        `UPDATE ${tables.installs} i SET use_count=i.use_count+b.n FROM
        jsonb_to_recordset($2::jsonb) b(installation uuid,"user" uuid,skill uuid,n bigint)
        WHERE i.namespace=$1 AND i.id=b.installation AND i.user_id=b."user" AND i.skill_id=b.skill
        AND i.scope<>'global' AND i.installed_at IS NOT NULL`,
        [tables.namespace, JSON.stringify([...personal.values()])],
      )
      if (result.rowCount !== personal.size) corrupt('usage references an unknown installation')
      personal.clear()
    }
    if (historical.size) {
      const result = await client.query(
        `UPDATE ${tables.packages} p SET historical_uses=p.historical_uses+b.n
        FROM jsonb_to_recordset($2::jsonb) b(id uuid,n bigint) WHERE p.namespace=$1 AND p.id=b.id`,
        [tables.namespace, JSON.stringify([...historical].map(([id, n]) => ({ id, n })))],
      )
      if (result.rowCount !== historical.size) corrupt('usage references an unknown release')
      historical.clear()
    }
  }
  for await (const { key, value } of legacyRows(client, db, 'skill_marketplace', 'usage')) {
    if (!/^[a-f0-9]{64}$/.test(key)) corrupt('invalid legacy event key')
    if (skillId(value)) {
      historical.set(value, (historical.get(value) ?? 0) + 1)
    } else {
      if (
        !object(value) ||
        !skillId(value.installationId) ||
        !skillId(value.userId) ||
        !skillId(value.skillId) ||
        typeof value.usedAt !== 'number' ||
        !Number.isSafeInteger(value.usedAt) ||
        value.usedAt < 0
      )
        corrupt('invalid legacy event')
      const k = JSON.stringify([value.installationId, value.userId, value.skillId])
      const previous = personal.get(k)
      personal.set(k, {
        installation: value.installationId,
        user: value.userId,
        skill: value.skillId,
        n: (previous?.n ?? 0) + 1,
      })
    }
    if (++used % 512 === 0) await flush()
  }
  await flush()
  const total = await client.query<{ count: string }>(
    `SELECT COALESCE((SELECT sum(historical_uses) FROM ${tables.packages}
    WHERE namespace=$1),0)+COALESCE((SELECT sum(use_count) FROM ${tables.installs} WHERE namespace=$1),0) AS count`,
    [tables.namespace],
  )
  if (Number(total.rows[0].count) !== used) corrupt('usage totals differ')
}

export async function initializeMarket(
  client: SqlConnection,
  db: BusinessDatabase,
  tables: MarketTables,
): Promise<void> {
  // The persistence provider owns schema creation and this existing key/value metadata table.
  const metadata = db.table('_dsh_persistence_meta')
  const marker = 'skill-marketplace:relational:v1:' + tables.namespace
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [tables.packages + ':initialize'])
  const completed = await client.query<{ value: string }>(`SELECT value FROM ${metadata} WHERE key=$1`, [marker])
  if (completed.rows.length) {
    if (completed.rows[0].value !== '1') corrupt('unknown migration state')
    await client.query(`SELECT 1 FROM ${tables.packages},${tables.installs} LIMIT 0`)
    return
  }
  await createTables(client, tables)
  const occupied = await client.query(`SELECT 1 FROM ${tables.packages} WHERE namespace=$1 LIMIT 1`, [tables.namespace])
  if (occupied.rowCount) corrupt('target namespace contains an unmarked catalogue')
  const old = await client.query<{ version: number }>(
    `SELECT version FROM ${db.table('kv_units')}
    WHERE namespace=$1 AND name='skill_marketplace' FOR SHARE`,
    [tables.namespace],
  )
  if (old.rowCount && Number(old.rows[0].version) !== 1) throw new MarketError('MARKET_DATA_INVALID', 500)
  let packageCount = 0
  let installationCount = 0
  for await (const { key, value } of legacyRows(client, db, 'skill_marketplace', 'packages')) {
    if (!isPackage(value) || key !== value.id) corrupt('invalid legacy release ' + key)
    const zip = await legacyArtifact(client, db, value, 'archive')
    if (!zip) corrupt('missing archive ' + key)
    const icon = await legacyArtifact(client, db, value, 'icon')
    await insertRelease(client, tables, value, zip, icon, false)
    packageCount++
  }
  for await (const { key, value } of legacyRows(client, db, 'skill_marketplace', 'installs')) {
    if (!isStoredInstallation(value) || key !== value.id) corrupt('invalid legacy installation ' + key)
    const pkg = await client.query<{ name: string }>(
      `SELECT name FROM ${tables.packages} WHERE namespace=$1 AND id=$2`,
      [tables.namespace, value.skillId],
    )
    if (pkg.rows[0]?.name !== value.name) corrupt('installation release mismatch ' + key)
    await client.query(
      `INSERT INTO ${tables.installs} (${insertReceiptColumns}) VALUES (${receiptParams})`,
      receiptValues(
        tables.namespace,
        value.scope === 'global' ? { ...value, enabled: false } : normalizeInstallation(value),
      ),
    )
    installationCount++
  }
  const imported = await client.query<{ packages: string; installations: string }>(
    `SELECT
    (SELECT count(*) FROM ${tables.packages} WHERE namespace=$1) AS packages,
    (SELECT count(*) FROM ${tables.installs} WHERE namespace=$1) AS installations`,
    [tables.namespace],
  )
  if (
    Number(imported.rows[0].packages) !== packageCount ||
    Number(imported.rows[0].installations) !== installationCount
  ) {
    corrupt('catalogue migration counts differ')
  }
  await migrateCounts(client, db, tables)
  // This marker and all imported bytes, receipts and counters commit together or all roll back.
  await client.query(`INSERT INTO ${metadata}(key,value) VALUES ($1,'1')`, [marker])
}
