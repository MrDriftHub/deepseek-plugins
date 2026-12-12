// Run from the version's plugin workspace after installing dependencies and building ui-skills.
import { createHash } from 'node:crypto'
import { open } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { isDeepStrictEqual, parseArgs } from 'node:util'

const {
  values: args,
  positionals: [mode, ...rest],
} = parseArgs({
  options: Object.fromEntries(['schema', 'namespace', 'plugin', 'file'].map((k) => [k, { type: 'string' }])),
  allowPositionals: true,
})
const { schema, namespace, plugin, file } = args
if (
  !['check', 'archive', 'restore'].includes(mode) ||
  rest.length ||
  !schema ||
  !namespace ||
  !['rag', 'skills', 'both'].includes(plugin) ||
  (mode === 'check' ? !!file : !file)
) {
  console.error(
    'Usage: node archive-plugin-kv.mjs check|archive|restore --schema NAME --namespace NAME --plugin rag|skills|both [--file PATH]',
  )
  process.exit(2)
}
if (!process.env.DSH_PERSISTENCE_POSTGRES_URL) throw Error('Set DSH_PERSISTENCE_POSTGRES_URL to the business database')
const { Client } = createRequire(new URL('../packages/ui-rag/package.json', import.meta.url))('pg')
const client = new Client({
  connectionString: process.env.DSH_PERSISTENCE_POSTGRES_URL,
  application_name: 'dsh-archive-plugin-kv',
})
const quote = (value) => '"' + value.replaceAll('"', '""') + '"'
const name = (table) => quote(schema) + '.' + quote(table)
const records = name('kv_records')
const digest = (input) => createHash('sha256').update(input).digest('hex')
const format = 'dsh-retired-kv/1'
const isUuid = (value) => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
const labels = Object.create(null)
const selected = (group) => plugin === group || plugin === 'both'
function count(label, amount = 1) {
  labels[label] = (labels[label] ?? 0) + amount
}
function requireMatch(test, detail) {
  if (!test) throw Error('Verification failed: ' + detail)
}
const query = (sql, params) => client.query(sql, params)
function recognized({ unit, table_name: table }) {
  return (
    (selected('skills') &&
      ((unit === 'skill_marketplace' && ['packages', 'installs', 'usage'].includes(table)) ||
        (/^skill_(archive|icon)_[a-f0-9]{64}$/.test(unit) && table === 'chunks'))) ||
    (selected('rag') && unit === 'ui_rag' && ['libraries', 'documents', 'chunks'].includes(table))
  )
}
async function requireMarker(key) {
  const { rows } = await query('SELECT value FROM ' + name('_dsh_persistence_meta') + ' WHERE key=$1', [key])
  requireMatch(rows[0]?.value === '1', 'missing cutover marker ' + key)
}
async function* legacy(unit, table) {
  let after = ''
  // Each legacy RAG row contains an entire document generation, including all bodies.
  const batchSize = unit === 'ui_rag' && table === 'chunks' ? 1 : 64
  for (;;) {
    const { rows } = await query(
      `SELECT unit,table_name,key_hash,key,value FROM ${records}
      WHERE namespace=$1 AND unit=$2 AND table_name=$3 AND key_hash>$4 ORDER BY key_hash LIMIT $5`,
      [namespace, unit, table, after, batchSize],
    )
    if (!rows.length) return
    for (const row of rows) {
      requireMatch(row.key_hash === digest(row.key) && typeof JSON.parse(row.key) === 'string', unit + ' key integrity')
      yield row
    }
    after = rows.at(-1).key_hash
  }
}
let output
let sha = createHash('sha256')
let recordCount = 0
async function line(value) {
  const data = JSON.stringify(value) + '\n'
  await output.writeFile(data)
  sha.update(data)
}
async function retire(row, label) {
  requireMatch(recognized(row), 'record scope')
  count(label)
  if (mode === 'check') return
  await line(row)
  const result = await query(
    `DELETE FROM ${records} WHERE namespace=$1 AND unit=$2 AND table_name=$3
    AND key_hash=$4 AND key=$5 AND value=$6`,
    [namespace, row.unit, row.table_name, row.key_hash, row.key, row.value],
  )
  requireMatch(result.rowCount === 1, 'source row changed during archive')
  recordCount++
}
async function skills() {
  await requireMarker('skill-marketplace:relational:v1:' + namespace)
  const { binaryUnit, isPackage, isStoredInstallation, normalizeInstallation, publicationKey, readBlob } = await import(
    '../packages/ui-skills/lib/store.js'
  )
  const { receiptValues } = await import('../packages/ui-skills/lib/sql-records.js')
  const usageByReceipt = new Map()
  const usageByRelease = new Map()
  const installsByRelease = new Map()
  const receipts = new Map()
  const releases = new Map()
  const increment = (map, id) => map.set(id, (map.get(id) ?? 0n) + 1n)

  for await (const row of legacy('skill_marketplace', 'packages')) {
    const old = JSON.parse(row.value)
    requireMatch(isPackage(old) && old.id === JSON.parse(row.key), 'legacy release')
    const {
      rows: [target],
    } = await query(
      `SELECT id,name,description,filename,publisher_id,publication_key,created_at,
      removed_at,install_count,historical_uses,icon_type,archive_sha256,icon_sha256,
      encode(sha256(archive_bytes),'hex') AS archive_digest,encode(sha256(icon_bytes),'hex') AS icon_digest
      FROM ${name('skill_packages')} WHERE namespace=$1 AND id=$2`,
      [namespace, old.id],
    )
    requireMatch(
      target &&
        target.name === old.name &&
        target.description === old.description &&
        target.filename === old.filename &&
        target.publisher_id === old.publisherId &&
        target.publication_key === publicationKey(old) &&
        Number(target.created_at) === old.createdAt &&
        (old.removedAt == null || (target.removed_at != null && Number(target.removed_at) === old.removedAt)) &&
        target.icon_type === (old.icon?.type ?? null),
      'release metadata ' + old.id,
    )
    for (const kind of ['archive', 'icon']) {
      const wanted = old[kind]
      requireMatch(
        (wanted?.sha256 ?? null) === target[kind + '_digest'] && target[kind + '_digest'] === target[kind + '_sha256'],
        'target ' + kind + ' digest ' + old.id,
      )
      if (!wanted) continue
      const unit = binaryUnit(old, kind).name
      const chunks = Object.create(null)
      const parts = []
      for await (const part of legacy(unit, 'chunks')) {
        chunks[JSON.parse(part.key)] = JSON.parse(part.value)
        parts.push(part)
      }
      readBlob(chunks, wanted) // Verifies every old part, decoded length, order and SHA-256.
      for (const part of parts) await retire(part, 'skills.' + kind + '_parts')
    }
    releases.set(old.id, target)
    await retire(row, 'skills.packages')
  }
  for await (const row of legacy('skill_marketplace', 'installs')) {
    const old = JSON.parse(row.value)
    requireMatch(isStoredInstallation(old) && old.id === JSON.parse(row.key), 'legacy receipt')
    const normalized = old.scope === 'global' ? { ...old, enabled: false } : normalizeInstallation(old)
    const expected = receiptValues(namespace, normalized)
    const {
      rows: [target],
    } = await query(
      `SELECT id,user_id,skill_id,scope,name,description,when_to_use,invocation,content_digest,files,created_at,installed_at,use_count,
      project_id,workspace_id,directory,target_key,target_hash FROM ${name('skill_installations')}
      WHERE namespace=$1 AND id=$2`,
      [namespace, old.id],
    )
    requireMatch(
      target &&
        target.user_id === old.userId &&
        target.skill_id === old.skillId &&
        target.name === old.name &&
        target.description === old.description &&
        target.when_to_use === (old.whenToUse ?? null) &&
        isDeepStrictEqual(target.invocation, old.invocation) &&
        target.content_digest === old.contentDigest &&
        isDeepStrictEqual(target.files, old.files ?? null) &&
        target.scope === old.scope &&
        Number(target.created_at) === old.createdAt &&
        target.target_key === expected[5] &&
        target.target_hash === expected[6] &&
        target.project_id === (old.projectId ?? null) &&
        target.workspace_id === (old.workspaceId ?? null) &&
        target.directory === (old.directory ?? null),
      'installation identity ' + old.id,
    )
    const wasInstalled = old.scope === 'global' ? old.status === 'installed' : normalized.installedAt != null
    if (wasInstalled) {
      if (old.scope !== 'global') requireMatch(target.installed_at != null, 'installation timestamp ' + old.id)
      increment(installsByRelease, old.skillId)
    }
    requireMatch(releases.has(old.skillId), 'installation has no archived release')
    receipts.set(old.id, target)
    await retire(row, 'skills.installs')
  }
  for await (const row of legacy('skill_marketplace', 'usage')) {
    const old = JSON.parse(row.value)
    requireMatch(/^[0-9a-f]{64}$/.test(JSON.parse(row.key)), 'legacy usage key')
    if (typeof old === 'string') {
      requireMatch(releases.has(old), 'historical usage release')
      increment(usageByRelease, old)
    } else {
      const target = old && receipts.get(old.installationId)
      requireMatch(
        target &&
          target.user_id === old.userId &&
          target.skill_id === old.skillId &&
          target.scope !== 'global' &&
          target.installed_at != null &&
          Number.isSafeInteger(old.usedAt) &&
          old.usedAt >= 0,
        'personal usage receipt',
      )
      increment(usageByReceipt, old.installationId)
    }
    await retire(row, 'skills.usage')
  }
  // Live counters may have increased since cutover; do not reset them to the historical baseline.
  for (const [id, target] of releases) {
    requireMatch(
      BigInt(target.install_count) >= (installsByRelease.get(id) ?? 0n) &&
        BigInt(target.historical_uses) >= (usageByRelease.get(id) ?? 0n),
      'release totals ' + id,
    )
  }
  for (const [id, n] of usageByReceipt) {
    requireMatch(BigInt(receipts.get(id).use_count) >= n, 'installation usage ' + id)
  }
}
async function rag() {
  const { readCatalogRecord } = await import('../packages/ui-rag/src/server/storage/postgres-catalog.js')
  const {
    rows: [global],
  } = await query(`SELECT value FROM ${name('kv_globals')} WHERE namespace=$1 AND unit='ui_rag'`, [namespace])
  const settings = global && JSON.parse(global.value)
  requireMatch(settings?.chunkStorage === 'postgres' && isUuid(settings.namespace), 'relational RAG store')
  const scope = namespace + '/' + settings.namespace
  await requireMarker('ui-rag:catalog:v1:' + scope)
  const tables = {
    libraries: name('rag_libraries'),
    documents: name('rag_documents'),
    generations: name('rag_generations'),
  }
  for (const table of ['libraries', 'documents', 'chunks']) {
    for await (const row of legacy('ui_rag', table)) {
      const id = JSON.parse(row.key)
      const old = JSON.parse(row.value)
      requireMatch(isUuid(id), 'legacy RAG key')
      let current
      if (table === 'chunks') {
        const { rows } = await query(
          `SELECT c.chunk_id,c.ordinal,c.generation_chunks,c.locator,c.page,b.body FROM ${name('rag_chunks')} c
          JOIN ${name('rag_chunk_bodies')} b USING(scope,chunk_id)
          JOIN ${tables.generations} g ON g.scope=c.scope AND g.id=c.generation_id AND g.document_id=c.document_id
          JOIN ${tables.documents} d ON d.scope=c.scope AND d.id=c.document_id AND d.library_id=c.library_id
          WHERE c.scope=$1 AND c.generation_id=$2 ORDER BY c.ordinal`,
          [scope, id],
        )
        if (
          rows.length &&
          rows[0].generation_chunks === rows.length &&
          rows.every((r, i) => r.ordinal === i && r.chunk_id === id + '/' + i)
        ) {
          current = rows.map((r) => ({
            locator: JSON.parse(r.locator),
            text: r.body,
            ...(r.page == null ? {} : { page: r.page }),
          }))
        }
      } else {
        current = await readCatalogRecord(client, tables, scope, table, id)
      }
      if (isDeepStrictEqual(old, current)) await retire(row, 'rag.' + table)
      else count('retained.rag.' + table + '.missing_or_changed')
    }
  }
}
async function overview() {
  const { rows } = await query(
    `SELECT unit,table_name,count(*) AS n FROM ${records}
    WHERE namespace=$1 AND (unit='ui_rag' OR unit='skill_marketplace' OR unit ~ '^skill_(archive|icon)_[a-f0-9]{64}$')
    GROUP BY unit,table_name`,
    [namespace],
  )
  for (const r of rows) {
    const group = r.unit === 'ui_rag' ? 'rag' : 'skills'
    if (!selected(group)) continue
    const table =
      r.unit === 'skill_marketplace' || r.unit === 'ui_rag'
        ? r.table_name
        : (r.unit.startsWith('skill_icon_') ? 'icon' : 'archive') +
          '_' +
          (r.table_name === 'chunks' ? 'parts' : r.table_name)
    count('source.' + group + '.' + table, Number(r.n))
    if (!recognized(r)) count('retained.' + group + '.' + table, Number(r.n))
  }
}
async function restore(header) {
  const input = await open(file, 'r')
  try {
    let state = 'header',
      restored = 0
    for await (const raw of createInterface({
      input: input.createReadStream({ autoClose: false }),
      crlfDelay: Infinity,
    })) {
      const row = JSON.parse(raw)
      if (state === 'header') {
        requireMatch(isDeepStrictEqual(row, header), 'archive database / schema / namespace / plugin')
        state = 'records'
      } else if (state === 'records' && row?.end === true) {
        requireMatch(row.records === recordCount && row.sha256 === sha.digest('hex'), 'archive checksum and count')
        state = 'done'
        continue
      } else {
        requireMatch(
          state === 'records' &&
            row &&
            recognized(row) &&
            typeof row.key === 'string' &&
            row.key_hash === digest(row.key) &&
            typeof row.value === 'string',
          'archive row',
        )
        JSON.parse(row.value)
        const p = [namespace, row.unit, row.table_name, row.key_hash, row.key, row.value]
        const result = await query(
          `INSERT INTO ${records}(namespace,unit,table_name,key_hash,key,value)
          VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT (namespace,unit,table_name,key_hash) DO NOTHING`,
          p,
        )
        if (result.rowCount) restored++
        else {
          const current = await query(
            `SELECT 1 FROM ${records} WHERE namespace=$1 AND unit=$2 AND table_name=$3
            AND key_hash=$4 AND key=$5 AND value=$6`,
            p,
          )
          requireMatch(current.rowCount === 1, 'conflicting legacy row; all restore writes rolled back')
        }
        recordCount++
      }
      sha.update(raw + '\n')
    }
    requireMatch(state === 'done', 'missing archive footer')
    count('restored', restored)
    count('already_present', recordCount - restored)
  } finally {
    await input.close()
  }
}
try {
  await client.connect()
  await query('BEGIN ISOLATION LEVEL REPEATABLE READ' + (mode === 'check' ? ' READ ONLY' : ''))
  await query("SET LOCAL lock_timeout='5s'")
  const {
    rows: [identity],
  } = await query('SELECT current_database() AS database')
  const header = { format, database: identity.database, schema, namespace, plugin }
  if (mode === 'restore') await restore(header)
  else {
    if (mode === 'archive') {
      output = await open(file, 'wx', 0o600)
      await line(header)
    }
    await overview()
    if (selected('skills')) await skills()
    if (selected('rag')) await rag()
    for (const artifact of ['archive_parts', 'icon_parts']) {
      const unverified = (labels['source.skills.' + artifact] ?? 0) - (labels['skills.' + artifact] ?? 0)
      if (unverified > 0) count('retained.skills.' + artifact + '.unreferenced', unverified)
    }
    if (output) {
      await output.writeFile(JSON.stringify({ end: true, records: recordCount, sha256: sha.digest('hex') }) + '\n')
      await output.sync()
      await output.close()
      output = undefined
      const dir = await open(dirname(file), 'r')
      try {
        await dir.sync()
      } finally {
        await dir.close()
      }
    }
  }
  await query('COMMIT')
  console.log(JSON.stringify({ mode, ...header, counts: labels }, null, 2))
} catch (error) {
  await query('ROLLBACK').catch(() => {})
  console.error(error instanceof SyntaxError ? 'Invalid JSON in a legacy record or archive' : error.message)
  process.exitCode = 1
} finally {
  if (output) await output.close().catch(() => {})
  await client.end().catch(() => {})
}
