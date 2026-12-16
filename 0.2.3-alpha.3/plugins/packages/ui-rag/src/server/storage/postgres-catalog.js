import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'

// PostgreSQL text cannot store NUL or unpaired UTF-16 surrogates, both valid in
// older JSON records. Escape only those strings (and the escape prefix itself).
const escapePrefix = '\x1e'
function encode(value) {
  if (typeof value !== 'string') return value
  return value.includes('\0') || value.startsWith(escapePrefix) || !value.isWellFormed()
    ? escapePrefix + JSON.stringify(value) : value
}
function decode(value) {
  return typeof value === 'string' && value.startsWith(escapePrefix) ? JSON.parse(value.slice(1)) : value
}
export { encode as encodeCatalogText }
export const publishedDocumentSql = `COALESCE(d.published, d.status='ready' OR NULLIF(d.index_key,'') IS NOT NULL
  OR (d.active_generation_id IS NOT NULL AND d.rebuild_generation_id IS NOT NULL))`
const optional = (source) => Object.fromEntries(Object.entries(source).filter(([, value]) => value != null))
const json = (value) => value == null ? null : JSON.stringify(value)
const sha256 = (text) => createHash('sha256').update(text).digest('hex')

function commonRow(record) {
  return {
    id: record.id, author_id: encode(record.authorId), author: encode(record.author),
    owner_id: encode(record.ownerId), visibility: record.visibility, updated: encode(record.updated),
    retired_at: record.retiredAt, retirement_revision: record.retirementRevision, name: encode(record.name),
  }
}
function libraryRow(lib) {
  return {
    ...commonRow(lib), description: encode(lib.description), closing: lib.closing, deleting: lib.deleting, rebuild_job: json(lib.rebuildJob),
    removed: false,
  }
}
function documentRow(doc) {
  return {
    ...commonRow(doc), library_id: doc.libraryId, size_bytes: doc.size, digest: encode(doc.digest),
    status: doc.status, storage: doc.storage, ssh_home: doc.sshHome, published: doc.published, message: encode(doc.message), target_visibility: doc.target,
    active_generation_id: doc.generation, index_key: encode(doc.indexKey), pending_index_key: encode(doc.pending),
    chunking: json(doc.chunking), import_id: doc.importId, rebuild_generation_id: doc.rebuild?.generation,
  }
}
function asRecord(row, table) {
  const record = optional({
    id: row.id, authorId: decode(row.author_id), author: decode(row.author), ownerId: decode(row.owner_id),
    retiredAt: row.retired_at, retirementRevision: row.retirement_revision, visibility: row.visibility,
    updated: decode(row.updated), name: decode(row.name),
  })
  if (table === 'libraries') return {
    ...record, ...optional({ description: decode(row.description), closing: row.closing, deleting: row.deleting, rebuildJob: row.rebuild_job }),
  }
  return { ...record, ...optional({
    libraryId: row.library_id, size: row.size_bytes, digest: decode(row.digest), status: row.status,
    storage: row.storage, sshHome: row.ssh_home, published: row.published, message: decode(row.message), target: row.target_visibility,
    generation: row.active_generation_id, indexKey: decode(row.index_key), pending: decode(row.pending_index_key),
    chunking: row.chunking, importId: row.import_id,
    rebuild: row.rebuild_generation_id && { generation: row.rebuild_generation_id, chunking: row.rebuild_chunking },
  }) }
}

function selectRecords(tables, table) {
  if (table === 'libraries') return `SELECT r.* FROM ${tables.libraries} r WHERE r.scope=$1 AND NOT r.removed`
  if (table !== 'documents') throw new Error('Unknown RAG catalogue table')
  return `SELECT r.id,r.author_id,r.author,r.owner_id,r.retired_at,r.retirement_revision,r.visibility,r.updated,
    r.name,r.library_id,r.size_bytes,r.digest,r.status,r.storage,r.ssh_home,r.published,r.message,r.target_visibility,
    r.active_generation_id,r.index_key,r.pending_index_key,r.chunking,r.import_id,r.rebuild_generation_id,
    g.chunking AS rebuild_chunking FROM ${tables.documents} r
    LEFT JOIN ${tables.generations} g ON g.scope=r.scope AND g.document_id=r.id AND g.id=r.rebuild_generation_id
    WHERE r.scope=$1`
}

export async function readCatalogRecord(client, tables, scope, table, id) {
  const { rows } = await client.query(selectRecords(tables, table) + ' AND r.id=$2', [scope, id])
  if (rows.length) return asRecord(rows[0], table)
}

async function legacyTable(client, chunks, table, schema) {
  const records = new Map()
  let cursor = ''
  for (;;) {
    const { rows } = await client.query(`SELECT key_hash,key,value FROM ${chunks.db.table('kv_records')}
      WHERE namespace=$1 AND unit='ui_rag' AND table_name=$2 AND key_hash>$3 ORDER BY key_hash LIMIT 256`,
    [chunks.db.namespace, table, cursor])
    for (const row of rows) {
      const key = JSON.parse(row.key)
      const record = schema.parse(JSON.parse(row.value))
      if (key !== record.id || sha256(row.key) !== row.key_hash || records.has(key))
        throw new Error('知识库迁移遇到不一致的旧记录标识：' + table)
      records.set(key, record)
    }
    if (rows.length < 256) return records
    cursor = rows.at(-1).key_hash
  }
}
export function legacyDocuments(chunks, schema) {
  return chunks.db.read((client) => legacyTable(client, chunks, 'documents', schema))
}

export async function createTables(client, t) {
  await client.query(`CREATE TABLE IF NOT EXISTS ${t.libraries} (
    scope text NOT NULL,id uuid NOT NULL, author_id text,author text,owner_id text,visibility text,
    updated text,retired_at double precision,retirement_revision double precision,name text,description text,
    closing boolean,deleting boolean,rebuild_job json,removed boolean NOT NULL DEFAULT false,
    PRIMARY KEY(scope,id), CHECK (removed OR (author_id IS NOT NULL AND author IS NOT NULL AND
      name IS NOT NULL AND description IS NOT NULL AND visibility IS NOT NULL AND updated IS NOT NULL)),
    CHECK (visibility IN ('public','private'))) `)
  await client.query(`CREATE TABLE IF NOT EXISTS ${t.documents} (
    scope text NOT NULL,id uuid NOT NULL,library_id uuid NOT NULL,author_id text NOT NULL,author text NOT NULL,
    owner_id text,visibility text NOT NULL CHECK (visibility IN ('public','private')),updated text NOT NULL,
    retired_at double precision,retirement_revision double precision,name text NOT NULL,size_bytes double precision NOT NULL,
    digest text NOT NULL,status text NOT NULL,storage text,ssh_home text,published boolean,message text,target_visibility text,active_generation_id uuid,
    index_key text,pending_index_key text,chunking json,import_id uuid,rebuild_generation_id uuid,parsed_text text,
    PRIMARY KEY(scope,id),FOREIGN KEY(scope,library_id) REFERENCES ${t.libraries}(scope,id))`)
  await client.query(`CREATE TABLE IF NOT EXISTS ${t.generations} (
    scope text NOT NULL,id uuid NOT NULL,document_id uuid NOT NULL,chunking json,
    status text NOT NULL CHECK(status IN ('queued','building','ready','failed','superseded')),
    index_key text, PRIMARY KEY(scope,id),UNIQUE(scope,document_id,id),
    FOREIGN KEY(scope,document_id) REFERENCES ${t.documents}(scope,id) ON DELETE CASCADE)`)
  // Both endpoints must belong to the same scope AND document. Deferring the
  // check allows the document and its generations to be published in one commit.
  for (const column of ['active_generation_id', 'rebuild_generation_id']) {
    const name = 'rag_documents_' + column + '_fk'
    const found = await client.query('SELECT 1 FROM pg_constraint WHERE conrelid=$1::regclass AND conname=$2',
      [t.documents, name])
    if (!found.rowCount) await client.query(`ALTER TABLE ${t.documents} ADD CONSTRAINT ${name}
      FOREIGN KEY(scope,id,${column}) REFERENCES ${t.generations}(scope,document_id,id) DEFERRABLE INITIALLY DEFERRED`)
  }
  await client.query(`CREATE INDEX IF NOT EXISTS rag_documents_library_idx ON ${t.documents}(scope,library_id)`)
  await client.query(`CREATE INDEX IF NOT EXISTS rag_documents_visible_idx
    ON ${t.documents}(scope,library_id,visibility,(COALESCE(owner_id,author_id))) WHERE retired_at IS NULL`)
  await client.query(`CREATE INDEX IF NOT EXISTS rag_libraries_visible_idx
    ON ${t.libraries}(scope,visibility,(COALESCE(owner_id,author_id))) WHERE retired_at IS NULL AND NOT removed`)
  await client.query(`CREATE INDEX IF NOT EXISTS rag_generations_superseded_idx
    ON ${t.generations}(scope,id) WHERE status='superseded'`)
}

function generations(doc) {
  const buildStatus = doc.status === 'indexing' ? 'building' : doc.status === 'failed' ? 'failed' : 'queued'
  const active = {
    id: doc.generation || doc.id, document_id: doc.id, chunking: json(doc.chunking),
    status: (doc.published ?? (doc.rebuild || doc.generation || doc.indexKey || doc.status === 'ready')) ? 'ready' : buildStatus,
    index_key: encode(doc.indexKey),
  }
  if (!doc.rebuild) return [active]
  if (doc.rebuild.generation === active.id) throw new Error('重建版本和当前版本冲突：' + doc.id)
  return [active, {
    id: doc.rebuild.generation, document_id: doc.id, chunking: json(doc.rebuild.chunking),
    status: buildStatus, index_key: encode(doc.pending),
  }]
}

// Field names come exclusively from the three static row mappers above.
async function writeRows(client, scope, table, rows, options = {}) {
  for (let offset = 0; offset < rows.length; offset += 128) {
    const batch = rows.slice(offset, offset + 128)
    const columns = Object.keys(batch[0])
    const args = [scope]
    const groups = batch.map(row => '($1,' + columns.map(name => '$' + args.push(row[name] ?? null)).join(',') + ')')
    const update = columns.filter(c => c !== 'id').map(c => c + '=EXCLUDED.' + c).join(',')
    const onConflict = options.insert ? '' : ' ON CONFLICT(scope,id) DO UPDATE SET ' + update +
      (options.generation ? ' WHERE target.document_id=EXCLUDED.document_id' : '')
    const result = await client.query(`INSERT INTO ${table} AS target(scope,${columns.join(',')}) VALUES ${groups.join(',')}` + onConflict, args)
    if (result.rowCount !== batch.length) throw new Error('知识库分块版本已属于其他文档')
  }
}

export class PostgresCatalog {
  constructor(chunks, library, document, writer) {
    this.chunks = chunks
    this.writer = writer
    this.purges = new Map()
    this.scope = chunks.scope
    this.tables = {
      libraries: chunks.db.table('rag_libraries'), documents: chunks.db.table('rag_documents'),
      generations: chunks.db.table('rag_generations'),
    }
    this.schemas = {libraries: library, documents: document}
  }

  async loadRecords(client, legacy) {
    const loaded = {}
    for (const table of ['libraries', 'documents']) {
      const { rows } = await client.query(selectRecords(this.tables, table), [this.scope])
      loaded[table] = new Map(rows.map(row => [row.id, this.schemas[table].parse(asRecord(row, table))]))
      if (legacy && !isDeepStrictEqual(loaded[table], legacy[table]))
        throw new Error('知识库元数据迁移逐条校验失败：' + table)
    }
    return loaded
  }

  async open(settings) {
    const { scope, tables } = this
    const records = await this.chunks.transaction(async client => {
      if (this.chunks.db.standalone) return this.loadRecords(client)
      const metadata = this.chunks.db.table('_dsh_persistence_meta')
      const marker = 'ui-rag:catalog:v1:' + scope
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [tables.documents + ':initialize'])
      const found = await client.query(`SELECT value FROM ${metadata} WHERE key=$1`, [marker])
      if (found.rows.length && found.rows[0].value !== '1') throw new Error('知识库元数据迁移标识不受支持')
      // Take a table DDL lock only on hosts upgrading a pre-existing catalogue.
      for (const [table, column, type] of [[tables.documents, 'published', 'boolean'], [tables.libraries, 'deleting', 'boolean'],
        [tables.documents, 'ssh_home', 'text'], [tables.documents, 'parsed_text', 'text']]) {
        const existing = await client.query(`SELECT to_regclass($1) AS relation,
          EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass($1) AND attname=$2 AND NOT attisdropped) AS has_column`, [table, column])
        if (existing.rows[0].relation && !existing.rows[0].has_column)
          await client.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`)
      }
      const oldText = await client.query(`SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass($1)
        AND attname='parsed_text' AND atttypid='jsonb'::regtype AND NOT attisdropped`, [tables.documents])
      if (oldText.rowCount) {
        await client.query(`CREATE OR REPLACE FUNCTION pg_temp.rag_plain_text(parts jsonb) RETURNS text
          LANGUAGE sql IMMUTABLE STRICT AS $$
          WITH sections AS (
            SELECT (part->>'page')::int AS page, part->>'text' AS body, ord
            FROM jsonb_array_elements(parts) WITH ORDINALITY AS s(part, ord)
          ), pages AS (
            SELECT page, string_agg(body, chr(10)||chr(10) ORDER BY ord) AS body FROM sections GROUP BY page
          )
          SELECT CASE WHEN max(page) IS NULL THEN max(body) ELSE
            (SELECT string_agg(coalesce(p.body,''), chr(12) ORDER BY n)
             FROM generate_series(1,(SELECT max(page) FROM pages)) n LEFT JOIN pages p ON p.page=n)
          END FROM pages $$`)
        await client.query(`ALTER TABLE ${tables.documents} ALTER COLUMN parsed_text TYPE text
          USING pg_temp.rag_plain_text(parsed_text)`)
      }
      let legacy
      if (!found.rows.length) {
        if (settings.catalogStorage) throw new Error('知识库元数据迁移标识缺失，请恢复业务存储备份')
        await createTables(client, tables)
      }
      const pageIndex = await client.query('SELECT to_regclass($1) AS existing', [this.chunks.db.table('rag_documents_page_idx')])
      if (!pageIndex.rows[0].existing) await client.query(`CREATE INDEX IF NOT EXISTS rag_documents_page_idx
        ON ${tables.documents}(scope,library_id,updated DESC,id) WHERE retired_at IS NULL`)
      if (!found.rows.length) {
        const occupied = await client.query(`SELECT 1 FROM ${tables.libraries} WHERE scope=$1 LIMIT 1`, [scope])
        if (occupied.rowCount) throw new Error('知识库元数据目标已有记录且缺少迁移标识')
        legacy = {}
        for (const table of ['libraries', 'documents'])
          legacy[table] = await legacyTable(client, this.chunks, table, this.schemas[table])
        await writeRows(client, scope, tables.libraries, Array.from(legacy.libraries.values(), libraryRow), {insert:true})
        const documents = Array.from(legacy.documents.values())
        // Older releases allowed deleting a library whose remaining documents
        // were sealed by account retirement. Retain only its ID for the archive FK.
        for (const doc of documents) {
          if (legacy.libraries.has(doc.libraryId)) continue
          if (doc.retiredAt == null) throw new Error('知识库文档缺少所属库：' + doc.id)
          await client.query(`INSERT INTO ${tables.libraries}(scope,id,removed) VALUES ($1,$2,true)
            ON CONFLICT (scope,id) DO NOTHING`, [scope, doc.libraryId])
        }
        await writeRows(client, scope, tables.documents, documents.map(documentRow), {insert:true})
        await writeRows(client, scope, tables.generations, documents.flatMap(generations), {insert:true})
      }
      const loaded = await this.loadRecords(client, legacy)
      if (legacy) await client.query(`INSERT INTO ${metadata}(key,value) VALUES ($1,'1')`, [marker])
      if (!settings.catalogStorage || !settings.chunkStorage) {
        const globals = this.chunks.db.table('kv_globals')
        const namespace = this.chunks.db.namespace
        const current = await client.query(`SELECT value FROM ${globals}
          WHERE namespace=$1 AND unit='ui_rag' FOR UPDATE`, [namespace])
        const value = current.rows.length && JSON.parse(current.rows[0].value)
        if (value?.namespace !== this.chunks.space || value.routeToken !== settings.routeToken)
          throw new Error('知识库迁移期间业务存储路由已变化')
        await client.query(`UPDATE ${globals} SET value=$2 WHERE namespace=$1 AND unit='ui_rag'`,
          [namespace, JSON.stringify({ ...value, chunkStorage: 'postgres', catalogStorage: 'postgres' })])
      }
      return loaded
    })
    await this.chunks.backfillStats(tables.documents)
    this.records = records
    this.libraries = this.table('libraries', records.libraries)
    this.docs = this.table('documents', records.documents)
    return this
  }

  table(table, records) {
    return {
      get: key => records.get(key),
      entries: () => Array.from(records.entries()).values(),
      put: (key, value) => this.enqueue(async () => {
        const next = this.schemas[table].parse(value)
        if (key !== next.id) throw new Error('知识库记录 ID 不一致')
        await this.persist(table, next)
        // The catalog cache is metadata only, even when publishing a rebuilt body.
        if (table === 'documents') delete next.parsedText
        records.set(key, next)
      }, table === 'libraries' ? key : value.libraryId),
      delete: key => this.enqueue(async () => {
        if (!records.has(key)) return false
        await this.remove(table, key)
        return records.delete(key)
      }, table === 'libraries' ? key : records.get(key)?.libraryId),
    }
  }

  async saveParsedText(doc, text) {
    const saved = await this.chunks.transaction(client => client.query(`UPDATE ${this.tables.documents} SET parsed_text=$4
      WHERE scope=$1 AND id=$2 AND digest=$3 AND parsed_text IS NULL`,
    [this.scope, doc.id, encode(doc.digest), text]))
    if (!saved.rowCount) return this.readParsedText(doc, undefined, 0, 2_100_000)
  }

  async parsedCharacters(doc) {
    const { rows } = await this.chunks.read(`SELECT char_length(parsed_text) AS characters
      FROM ${this.tables.documents} WHERE scope=$1 AND id=$2 AND digest=$3`,
    [this.scope, doc.id, encode(doc.digest)])
    return rows[0]?.characters ?? undefined
  }

  // Locate the line range in PostgreSQL so even a very large document only
  // sends the requested character window and counters back to the Host.
  async readWindow(doc, page, { startLine, endLine, offset, limit }) {
    const { rows } = await this.chunks.read(`WITH source AS MATERIALIZED (
        SELECT CASE WHEN $4::int IS NULL THEN parsed_text ELSE split_part(parsed_text,chr(12),$4) END AS body
        FROM ${this.tables.documents} WHERE scope=$1 AND id=$2 AND digest=$3 AND parsed_text IS NOT NULL
      ), lines AS MATERIALIZED (
        SELECT body, char_length(body) AS n,
          CASE WHEN $5::int > 1 OR $6::int IS NOT NULL THEN string_to_array(translate(body,chr(12),chr(10)),chr(10)) END AS parts
        FROM source
      ), bounds AS (
        SELECT body, n, CASE WHEN n=0 THEN 0 ELSE coalesce(cardinality(parts),
          n-char_length(translate(body,chr(10)||chr(12),''))+1) END AS total,
          CASE WHEN $5=1 THEN 0 ELSE least(n,1+char_length(array_to_string(parts[1:$5-1],chr(10)))) END AS lo,
          CASE WHEN $6 IS NULL OR $6>=cardinality(parts) THEN n
            ELSE char_length(array_to_string(parts[1:$6],chr(10))) END AS hi
        FROM lines
      ), selected AS (
        SELECT n,total,hi-lo AS length,substring(body FROM lo+1 FOR least($7::int,hi-lo)) AS prefix,
          substring(body FROM lo+1+$7 FOR least($8::int,greatest(0,hi-lo-$7))) AS result,
          CASE WHEN lo+$7+$8<hi THEN substring(body FROM lo+1+$7+$8 FOR 1) ELSE '' END AS following
        FROM bounds
      ) SELECT n AS "totalCharacters",total AS "totalLines",length,result AS text,right(prefix,1) AS previous,following,
        char_length(prefix)-char_length(translate(prefix,chr(10)||chr(12),'')) AS skipped FROM selected`,
    [this.scope, doc.id, encode(doc.digest), page ?? null, startLine, endLine ?? null, offset, limit])
    return rows[0]
  }

  async readParsedText(doc, page, offset, limit) {
    const { rows } = await this.chunks.read(`SELECT substring(
      CASE WHEN $4::int IS NULL THEN parsed_text ELSE split_part(parsed_text,chr(12),$4) END
      FROM $5::int FOR $6::int) AS body FROM ${this.tables.documents}
      WHERE scope=$1 AND id=$2 AND digest=$3`,
    [this.scope, doc.id, encode(doc.digest), page ?? null, offset + 1, limit])
    return rows[0]?.body
  }

  async searchableLibraryIds(userId, excluded) {
    const { rows } = await this.chunks.read(`SELECT id FROM ${this.tables.libraries}
      WHERE scope=$1 AND NOT removed AND retired_at IS NULL AND closing IS NOT TRUE AND deleting IS NOT TRUE
        AND (visibility='public' OR COALESCE(owner_id,author_id)=$2)
        AND NOT (id=ANY($3::uuid[])) ORDER BY id`, [this.scope, encode(userId), [...excluded]])
    return rows.map(row => row.id)
  }

  async documentPage(libraryId, userId, storage, page, pageSize, terms = []) {
    // Count and clamp against the same snapshot as the page. Inlining lets the
    // ordered page use the library index independently of the count.
    const { rows } = await this.chunks.read(`WITH visible AS NOT MATERIALIZED (
      SELECT d.id,d.library_id,d.name,d.author,d.visibility,d.updated,d.status,d.storage,d.message,d.index_key,d.rebuild_generation_id,
        COALESCE(l.owner_id,l.author_id)=$3 AS library_owned
      FROM ${this.tables.documents} d JOIN ${this.tables.libraries} l ON l.scope=d.scope AND l.id=d.library_id
      WHERE d.scope=$1 AND d.library_id=$2 AND d.retired_at IS NULL AND ${publishedDocumentSql}
        AND NOT l.removed AND l.retired_at IS NULL AND l.deleting IS NOT TRUE
        AND (COALESCE(l.owner_id,l.author_id)=$3 OR (l.visibility='public' AND l.closing IS NOT TRUE))
        AND (COALESCE(d.owner_id,d.author_id)=$3 OR
          (d.visibility='public' AND d.status NOT IN ('uploading','moving','deleting','archived')
            AND ($4::text IS NULL OR d.storage=$4)))
        AND (cardinality($7::text[]) = 0 OR NOT EXISTS (
          SELECT 1 FROM unnest($7::text[]) AS term(value) WHERE strpos(lower(d.name), term.value) = 0
        ))
    ), bounds AS (
      SELECT count(*) AS total, greatest(1,least($5::bigint,(count(*)+$6::int-1)/$6::int)) AS page FROM visible
    )
    SELECT b.total,b.page,doc.* FROM bounds b LEFT JOIN LATERAL (
      SELECT * FROM visible ORDER BY updated DESC,id LIMIT $6::int OFFSET ((b.page-1)*$6::int)
    ) doc ON true ORDER BY doc.updated DESC,doc.id`,
    [this.scope, libraryId, encode(userId), storage, page, pageSize, terms])
    return {
      page: Number(rows[0].page), total: Number(rows[0].total), owned: rows[0].library_owned === true,
      documents: rows.filter(row => row.id != null).map(row => asRecord(row, 'documents')),
    }
  }

  enqueue(operation, libraryId) {
    if (this.purges.has(libraryId)) return Promise.reject(new Error('知识库正在删除'))
    return this.closed ? Promise.reject(new Error('知识库存储已关闭')) : this.writer.run(operation)
  }

  close() {
    this.closed = true
    return Promise.allSettled([this.writer.tail, ...this.purges.values()])
  }

  // External vectors have their own durable cleanup ledger. A completed chunk
  // sweep may discard superseded version metadata once its local chunks are gone.
  pruneSuperseded() {
    return this.enqueue(() => this.chunks.transaction(client => client.query(
      `DELETE FROM ${this.tables.generations} g WHERE scope=$1 AND status='superseded'
        AND NOT EXISTS (SELECT 1 FROM ${this.tables.documents} d JOIN ${this.tables.libraries} l
          ON l.scope=d.scope AND l.id=d.library_id
          WHERE d.scope=g.scope AND d.id=g.document_id AND l.deleting IS TRUE)
        AND NOT EXISTS (SELECT 1 FROM ${this.chunks.chunks} c
          WHERE c.scope=g.scope AND c.generation_id=g.id AND c.ordinal=0)`, [this.scope])))
  }

  persist(table, next) {
    return this.chunks.transaction(async client => {
      if (table === 'libraries') {
        await writeRows(client, this.scope, this.tables.libraries, [libraryRow(next)])
        return
      }
      const versions = generations(next)
      const row = documentRow(next)
      if (next.parsedText !== undefined) row.parsed_text = next.parsedText
      await writeRows(client, this.scope, this.tables.documents, [row])
      await writeRows(client, this.scope, this.tables.generations, versions, {generation:true})
      await client.query(`UPDATE ${this.tables.generations} SET status='superseded' WHERE scope=$1
        AND document_id=$2 AND status<>'superseded' AND NOT(id=ANY($3::uuid[]))`,
      [this.scope, next.id, versions.map(v => v.id)])
    })
  }

  // The deletion worker calls this only after it has removed originals and external vectors.
  purgeLibrary(libraryId) {
    if (this.closed) return Promise.reject(new Error('知识库存储已关闭'))
    const running = this.purges.get(libraryId)
    if (running) return running
    // Wait for earlier catalogue writes, but let other libraries use the writer
    // while a potentially large chunk/body transaction is in progress.
    const work = this.writer.tail.then(async () => {
      const { scope, tables, chunks } = this
      await chunks.transaction(async client => {
        const args = [scope, libraryId]
        const lib = await client.query(`SELECT deleting FROM ${tables.libraries}
          WHERE scope=$1 AND id=$2 FOR UPDATE`, args)
        if (!lib.rowCount) return // A previous commit can succeed even if its acknowledgement was lost.
        if (lib.rows[0].deleting !== true) throw new Error('知识库尚未进入删除流程')

        // Remove cutover snapshots before losing the document/generation associations.
        // Body values can be large; only indexed identifiers are needed here.
        if (!chunks.db.standalone) await client.query(`WITH docs AS (
            SELECT id FROM ${tables.documents} WHERE scope=$1 AND library_id=$2
          ), versions AS (
            SELECT g.id FROM ${tables.generations} g JOIN docs ON docs.id=g.document_id WHERE g.scope=$1
            UNION SELECT generation_id FROM ${chunks.chunks} WHERE scope=$1 AND library_id=$2 AND ordinal=0
            UNION SELECT id FROM docs
          ), keys(table_name,key) AS (
            SELECT 'libraries',to_json($2::uuid)::text
            UNION ALL SELECT 'documents',to_json(id)::text FROM docs
            UNION ALL SELECT 'chunks',to_json(id)::text FROM versions
          )
          DELETE FROM ${chunks.db.table('kv_records')} k USING keys
          WHERE k.namespace=$3 AND k.unit='ui_rag' AND k.table_name=keys.table_name
            AND k.key_hash=encode(sha256(convert_to(keys.key,'UTF8')),'hex') AND k.key=keys.key`,
          [...args, chunks.db.namespace])
        await chunks.deleteLibraryChunks(client, libraryId)
        await client.query(`DELETE FROM ${tables.documents} WHERE scope=$1 AND library_id=$2`, args)
        await client.query(`DELETE FROM ${tables.libraries} WHERE scope=$1 AND id=$2`, args)
      })
      // Post-commit publication also reconciles a replay after an ambiguous commit.
      for (const [id, doc] of this.records.documents)
        if (doc.libraryId === libraryId) this.records.documents.delete(id)
      this.records.libraries.delete(libraryId)
    }).finally(() => this.purges.delete(libraryId))
    this.purges.set(libraryId, work)
    return work
  }

  remove(table, key) {
    const { scope, tables } = this
    return this.chunks.transaction(async client => {
      if (table === 'libraries') {
        const children = await client.query(`SELECT bool_or(retired_at IS NULL) AS has_live
          FROM ${tables.documents} WHERE scope=$1 AND library_id=$2`, [scope, key])
        if (children.rows[0].has_live === true) throw new Error('知识库仍包含未移除的文档')
        if (children.rows[0].has_live === false) {
          // Keep the archive reference, erase deleted library attributes.
          await client.query(`UPDATE ${tables.libraries} SET removed=true, author_id=NULL,author=NULL,
            owner_id=NULL,visibility=NULL,updated=NULL,retired_at=NULL,retirement_revision=NULL,name=NULL,
            description=NULL,closing=NULL,rebuild_job=NULL WHERE scope=$1 AND id=$2`, [scope,key])
        } else await client.query(`DELETE FROM ${tables.libraries} WHERE scope=$1 AND id=$2`, [scope,key])
      } else {
        const result = await client.query(`DELETE FROM ${tables.documents} WHERE scope=$1 AND id=$2 RETURNING library_id`, [scope,key])
        if (result.rowCount) await client.query(`DELETE FROM ${tables.libraries} l WHERE scope=$1 AND id=$2 AND removed
          AND NOT EXISTS(SELECT 1 FROM ${tables.documents} d WHERE d.scope=l.scope AND d.library_id=l.id)`,
        [scope,result.rows[0].library_id])
      }
      if (this.chunks.db.standalone) return
      const sourceKey = JSON.stringify(key)
      await client.query(`DELETE FROM ${this.chunks.db.table('kv_records')}
        WHERE namespace=$1 AND unit='ui_rag' AND table_name=$2 AND key_hash=$3 AND key=$4`,
      [this.chunks.db.namespace,table,sha256(sourceKey),sourceKey])
    })
  }
}
