import { createHash } from 'node:crypto'
import { annotateChunks } from '../documents/chunk-stats.js'
import { terms } from '../search/retrieval.js'
import { encodeCatalogText, publishedDocumentSql } from './postgres-catalog.js'

const sha256 = (input) => createHash('sha256').update(input).digest('hex')

// Use the business storage provider's schema, connection and namespace lease.
// The vector connection has no role in schema discovery or these statements.
export class PostgresChunks {
  constructor(database, space) {
    this.db = database
    this.space = space
    this.scope = database.namespace + '/' + space
    this.chunks = database.table('rag_chunks')
    this.bodies = database.table('rag_chunk_bodies')
  }

  async transaction(run) {
    const client = await (await this.db.ownedPool()).connect()
    let discard = false
    const onError = () => { discard = true }
    client.on('error', onError)
    try {
      await client.query('BEGIN')
      await this.db.guardWrite(client)
      const result = await run(client)
      await client.query('COMMIT')
      return result
    } catch (error) {
      await client.query('ROLLBACK').catch(() => { discard = true })
      throw error
    } finally {
      client.off('error', onError)
      client.release(discard)
    }
  }

  read(sql, values) {
    return this.db.read((pool) => pool.query(sql, values))
  }

  async matchesDomain(routeToken) {
    const globals = this.db.table('kv_globals')
    const { rows: tables } = await this.read('SELECT to_regclass($1) AS globals', [globals])
    if (!tables[0].globals) return false
    const { rows } = await this.read(
      `SELECT value FROM ${this.db.table('kv_globals')} WHERE namespace = $1 AND unit = 'ui_rag'`,
      [this.db.namespace],
    )
    const settings = rows.length ? JSON.parse(rows[0].value) : undefined
    return settings?.namespace === this.space && settings.routeToken === routeToken
  }

  async checkTables() {
    const { rows } = await this.read('SELECT to_regclass($1) AS chunks, to_regclass($2) AS bodies',
      [this.chunks, this.bodies])
    if (!rows[0].chunks || !rows[0].bodies) throw new Error('知识库分块表缺失，请恢复业务存储备份')
    const columns = await this.read(`SELECT 1 FROM pg_attribute WHERE attrelid=$1::regclass
      AND attname IN ('parent_chunk_id','document_chunks','document_characters','chunk_characters',
        'document_lines','start_line','end_line') AND NOT attisdropped`, [this.chunks])
    if (columns.rowCount !== 7) await this.transaction(client => this.addChunkColumns(client))
  }

  addChunkColumns(client) {
    return client.query(`ALTER TABLE ${this.chunks}
      ADD COLUMN IF NOT EXISTS parent_chunk_id text, ADD COLUMN IF NOT EXISTS chunk_role text,
      ADD COLUMN IF NOT EXISTS start_offset integer, ADD COLUMN IF NOT EXISTS end_offset integer,
      ADD COLUMN IF NOT EXISTS document_chunks integer, ADD COLUMN IF NOT EXISTS document_characters integer,
      ADD COLUMN IF NOT EXISTS chunk_characters integer, ADD COLUMN IF NOT EXISTS document_lines integer,
      ADD COLUMN IF NOT EXISTS start_line integer, ADD COLUMN IF NOT EXISTS end_line integer`)
  }

  async initialize() {
    await this.transaction(client => this.createTables(client))
  }

  async createTables(client) {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [this.chunks])
    await client.query(`CREATE TABLE IF NOT EXISTS ${this.chunks} (
      scope text NOT NULL, chunk_id text NOT NULL, library_id uuid NOT NULL, document_id uuid NOT NULL,
      generation_id uuid NOT NULL, ordinal integer NOT NULL CHECK (ordinal >= 0),
      locator text NOT NULL, page integer, token_count integer NOT NULL, term_freq jsonb NOT NULL,
      generation_chunks integer, generation_tokens bigint,
      PRIMARY KEY (scope, chunk_id), UNIQUE (scope, generation_id, ordinal)
    )`)
    await this.addChunkColumns(client)
    await client.query(`CREATE TABLE IF NOT EXISTS ${this.bodies} (
      scope text NOT NULL, chunk_id text NOT NULL, body json NOT NULL,
      PRIMARY KEY (scope, chunk_id),
      FOREIGN KEY (scope, chunk_id) REFERENCES ${this.chunks}(scope, chunk_id) ON DELETE CASCADE
    )`)
    await client.query(`CREATE INDEX IF NOT EXISTS rag_chunks_library_document_idx
      ON ${this.chunks} (scope, library_id, document_id)`)
    await client.query(`CREATE INDEX IF NOT EXISTS rag_chunks_terms_idx ON ${this.chunks} USING gin(term_freq)`)
    await client.query(`CREATE INDEX IF NOT EXISTS rag_chunks_generation_stats_idx
      ON ${this.chunks} (scope, generation_id) INCLUDE (generation_chunks, generation_tokens) WHERE ordinal = 0`)
  }

  // Each legacy generation was written atomically. Check its first chunk
  // through the existing index, then migrate one document per guarded
  // transaction. A restart resumes from the remaining generations.
  async backfillStats(documents) {
    const eligible = `d.scope=$1 AND d.status='ready' AND d.retired_at IS NULL
      AND d.rebuild_generation_id IS NULL AND d.parsed_text IS NOT NULL`
    const { rows } = await this.read(`SELECT d.id,c.generation_id FROM ${documents} d
      JOIN ${this.chunks} c ON c.scope=d.scope AND c.document_id=d.id
        AND c.generation_id=coalesce(d.active_generation_id,d.id) AND c.ordinal=0
      WHERE ${eligible} AND c.document_chunks IS NULL`, [this.scope])
    for (const { id, generation_id: generation } of rows) {
      await this.transaction(async client => {
        const { rows: [doc] } = await client.query(`SELECT d.parsed_text FROM ${documents} d
          WHERE ${eligible} AND d.id=$2 AND coalesce(d.active_generation_id,d.id)=$3 FOR UPDATE`,
          [this.scope, id, generation])
        if (!doc) return
        const parts = await this.sections(client, generation)
        if (!parts.length || parts.some(p => p.stats)) return
        annotateChunks(parts, doc.parsed_text)
        const { totalChunks, totalCharacters, totalLines } = parts[0].stats
        const result = await client.query(`UPDATE ${this.chunks} c SET
            document_chunks=$4,document_characters=$5,document_lines=$6,
            chunk_characters=s.chars,start_line=s.first_line,end_line=s.last_line
          FROM unnest($7::int[], $8::int[], $9::int[]) WITH ORDINALITY AS s(chars,first_line,last_line,n)
          WHERE c.scope=$1 AND c.document_id=$2 AND c.generation_id=$3
            AND c.ordinal=s.n-1 AND c.document_chunks IS NULL`,
          [this.scope, id, generation, totalChunks, totalCharacters, totalLines,
            parts.map(p => p.stats.chunkCharacters), parts.map(p => p.stats.startLine), parts.map(p => p.stats.endLine)])
        if (result.rowCount !== parts.length) throw new Error('知识库历史分块统计校验失败')
      })
    }
  }

  async migrate(documents, parse) {
    for (const [, doc] of documents.entries()) {
      if (doc.retiredAt !== undefined) continue
      for (const generation of new Set([doc.generation || doc.id, doc.rebuild?.generation].filter(Boolean))) {
        const key = JSON.stringify(generation)
        const { rows } = await this.read(`SELECT key, value FROM ${this.db.table('kv_records')}
          WHERE namespace = $1 AND unit = 'ui_rag' AND table_name = 'chunks' AND key_hash = $2`,
          [this.db.namespace, sha256(key)])
        if (!rows.length) {
          if (doc.status !== 'deleting' && (doc.status === 'ready' || doc.generation || doc.indexKey) &&
              generation === (doc.generation || doc.id))
            throw new Error('知识库已索引的文档缺少旧分块，无法完成迁移：' + doc.id)
          continue
        }
        if (rows[0].key !== key) throw new Error('知识库旧分块标识校验失败')
        const chunks = parse(JSON.parse(rows[0].value))
        await this.transaction(async (client) => {
          // A previous startup may have committed this generation and then
          // stopped before the global switch. Reuse its already verified copy.
          const prior = await client.query(`SELECT library_id,document_id,generation_chunks FROM ${this.chunks}
            WHERE scope = $1 AND generation_id = $2 AND ordinal = 0`, [this.scope, generation])
          const header = prior.rows[0]
          if (header?.document_id === doc.id && header.library_id === doc.libraryId &&
              header.generation_chunks === chunks.filter(c => c.role !== 'parent').length && sameSections(await this.sections(client, generation), chunks))
            return
          await this.replace(client, generation, chunks, doc)
          if (!sameSections(await this.sections(client, generation), chunks))
            throw new Error('知识库分块迁移校验失败：' + doc.id)
        })
      }
    }
  }

  async replace(client, generation, chunks, doc) {
    const existing = await client.query(`SELECT document_id FROM ${this.chunks} WHERE scope = $1
      AND generation_id = $2 AND ordinal = 0`, [this.scope, generation])
    if (existing.rows[0] && existing.rows[0].document_id !== doc.id)
      throw new Error('知识库文档分块版本冲突')
    await client.query(`DELETE FROM ${this.chunks} WHERE scope = $1 AND generation_id = $2`,
      [this.scope, generation])
    let totalTokens = 0
    for (let start = 0; start < chunks.length; start += 128) {
      const batch = chunks.slice(start, start + 128)
      const data = batch.map((chunk, index) => {
        const words = chunk.role === 'parent' ? [] : terms(chunk.text)
        const frequencies = Object.create(null)
        for (const word of words) frequencies[word] = (frequencies[word] || 0) + 1
        totalTokens += words.length
        const ordinal = start + index
        return { ordinal, chunk_id: generation + '/' + ordinal, locator: JSON.stringify(chunk.locator),
          page: chunk.page, chunk_role: chunk.role, start_offset: chunk.start, end_offset: chunk.end,
          document_chunks: chunk.stats?.totalChunks, document_characters: chunk.stats?.totalCharacters,
          chunk_characters: chunk.stats?.chunkCharacters, document_lines: chunk.stats?.totalLines,
          start_line: chunk.stats?.startLine, end_line: chunk.stats?.endLine,
          parent_chunk_id: chunk.parentOrdinal === undefined ? null : generation + '/' + chunk.parentOrdinal, token_count: words.length, term_freq: frequencies }
      })
      await client.query(`INSERT INTO ${this.chunks}
        (scope, library_id, document_id, generation_id, ordinal, chunk_id, locator, page, token_count, term_freq, chunk_role, parent_chunk_id, start_offset, end_offset,
          document_chunks,document_characters,chunk_characters,document_lines,start_line,end_line)
        SELECT $1,$2,$3,$4,ordinal,chunk_id,locator,page,token_count,term_freq,chunk_role,parent_chunk_id,start_offset,end_offset,
          document_chunks,document_characters,chunk_characters,document_lines,start_line,end_line FROM jsonb_to_recordset($5::jsonb)
        AS x(ordinal integer,chunk_id text,locator text,page integer,token_count integer,term_freq jsonb,chunk_role text,parent_chunk_id text,start_offset integer,end_offset integer,
          document_chunks integer,document_characters integer,chunk_characters integer,document_lines integer,start_line integer,end_line integer)`,
        [this.scope, doc.libraryId, doc.id, generation, JSON.stringify(data)])
      // JSON strings preserve NUL and unpaired UTF-16 code units from older
      // uploads, which PostgreSQL TEXT or JSONB cannot round-trip.
      await client.query(`INSERT INTO ${this.bodies} (scope, chunk_id, body)
        SELECT $1,k,b::json FROM unnest($2::text[],$3::text[]) AS t(k,b)`,
        [this.scope, data.map((r) => r.chunk_id), batch.map((c) => JSON.stringify(c.text))])
    }
    await client.query(`UPDATE ${this.chunks} SET generation_chunks = $3, generation_tokens = $4
      WHERE scope = $1 AND generation_id = $2 AND ordinal = 0`,
      [this.scope, generation, chunks.filter(c => c.role !== 'parent').length, totalTokens])
  }

  put(generation, chunks, doc) {
    return this.transaction((client) => this.replace(client, generation, chunks, doc))
  }

  async sections(client, generation) {
    const { rows } = await client.query(`SELECT ${sectionColumns} FROM ${this.chunks} c
      JOIN ${this.bodies} b USING (scope,chunk_id)
      WHERE c.scope = $1 AND c.generation_id = $2 ORDER BY c.ordinal`, [this.scope, generation])
    return rows.map(section)
  }
  async get(generation) {
    const chunks = await this.db.read((pool) => this.sections(pool, generation))
    return chunks.length ? chunks : undefined
  }
  async hasAny(generations) {
    const { rowCount } = await this.read(`SELECT 1 FROM ${this.chunks}
      WHERE scope = $1 AND generation_id = ANY($2::uuid[]) AND ordinal = 0 LIMIT 1`, [this.scope, generations])
    return rowCount > 0
  }
  async count(generation) {
    const { rows } = await this.read(`SELECT generation_chunks AS count FROM ${this.chunks}
      WHERE scope = $1 AND generation_id = $2 AND ordinal = 0`, [this.scope, generation])
    return rows[0]?.count ?? 0
  }
  delete(generation) {
    return this.transaction(async (client) => {
      await client.query(`DELETE FROM ${this.chunks} WHERE scope = $1 AND generation_id = $2`,
        [this.scope, generation])
      // Migration retained the original KV row as a cutover snapshot. An
      // explicit removal must erase this copy together with the relational data.
      if (this.db.standalone) return
      const key = JSON.stringify(generation)
      await client.query(`DELETE FROM ${this.db.table('kv_records')}
        WHERE namespace = $1 AND unit = 'ui_rag' AND table_name = 'chunks' AND key_hash = $2 AND key = $3`,
        [this.db.namespace, sha256(key), key])
    })
  }

  async deleteLibraryChunks(client, libraryId) {
    // The library/document index supplies the leading sort keys. Carry the last
    // document and chunk across statements so deleted rows are never revisited.
    let cursor
    for (;;) {
      const args = [this.scope, libraryId]
      if (cursor) args.push(cursor.document_id, cursor.chunk_id)
      const { rows } = await client.query(`WITH batch AS (
          SELECT document_id,chunk_id FROM ${this.chunks}
          WHERE scope=$1 AND library_id=$2 ${cursor ? 'AND (document_id,chunk_id)>($3::uuid,$4)' : ''}
          ORDER BY document_id,chunk_id LIMIT 4096
        ), removed AS (
          DELETE FROM ${this.chunks} c USING batch b
          WHERE c.scope=$1 AND c.library_id=$2 AND c.chunk_id=b.chunk_id
          RETURNING c.document_id,c.chunk_id
        ) SELECT document_id,chunk_id FROM removed ORDER BY document_id DESC,chunk_id DESC LIMIT 1`, args)
      if (!rows.length) return
      cursor = rows[0]
    }
  }

  async prune(live, deletingLibraries) {
    if (deletingLibraries?.size) {
      // The whole-library worker owns these generations, including earlier rebuilds.
      const { rows } = await this.read(`SELECT generation_id FROM ${this.chunks}
          WHERE scope=$1 AND ordinal=0 AND library_id=ANY($2::uuid[])
        UNION SELECT id FROM ${this.db.table('rag_documents')} WHERE scope=$1 AND library_id=ANY($2::uuid[])
        UNION SELECT g.id FROM ${this.db.table('rag_generations')} g
          JOIN ${this.db.table('rag_documents')} d ON d.scope=g.scope AND d.id=g.document_id
          WHERE d.scope=$1 AND d.library_id=ANY($2::uuid[])`, [this.scope, [...deletingLibraries]])
      live = new Set(live)
      for (const { generation_id } of rows) live.add(generation_id)
    }
    const { rows } = await this.read(`SELECT generation_id FROM ${this.chunks}
      WHERE scope = $1 AND ordinal = 0 AND NOT(generation_id = ANY($2::uuid[]))`, [this.scope, [...live]])
    for (const { generation_id } of rows) await this.delete(generation_id)
    if (this.db.standalone) return
    // Retired and superseded generations can exist only in the legacy source.
    // Select on keys only, so the large TOASTed arrays are never read.
    await this.transaction((client) => client.query(`DELETE FROM ${this.db.table('kv_records')}
      WHERE namespace = $1 AND unit = 'ui_rag' AND table_name = 'chunks' AND NOT(key = ANY($2::text[]))`,
      [this.db.namespace, Array.from(live, (id) => JSON.stringify(id))]))
  }

  searchScope(metadata, userId, libraryId, excluded, managedOnly, storage = 'managed') {
    const libraryIds = typeof libraryId === 'string' ? [libraryId] : libraryId
    const params = [this.scope, encodeCatalogText(userId), libraryIds ?? null, [...excluded], managedOnly ? storage : null]
    const visible = `SELECT d.id, COALESCE(d.active_generation_id,d.id) AS generation_id, d.index_key
      FROM ${metadata.tables.documents} d JOIN ${metadata.tables.libraries} l ON l.scope=d.scope AND l.id=d.library_id
      WHERE d.scope=$1 AND ($3::uuid[] IS NULL OR d.library_id=ANY($3::uuid[]))
        AND NOT (d.library_id=ANY($4::uuid[]))
        AND NOT l.removed AND l.retired_at IS NULL AND NOT COALESCE(l.closing,false) AND l.deleting IS NOT TRUE
        AND (l.visibility='public' OR COALESCE(l.owner_id,l.author_id)=$2)
        AND ${publishedDocumentSql}
        AND d.retired_at IS NULL AND d.status NOT IN ('uploading','moving','deleting','archived')
        AND (d.visibility='public' OR COALESCE(d.owner_id,d.author_id)=$2)
        AND ($5::text IS NULL OR d.storage=$5)`
    const inScope = '(c.document_id,c.generation_id) IN (SELECT id,generation_id FROM visible)'
    return {
      hasChunks: async () => {
        const { rowCount } = await this.read(`WITH visible AS (${visible})
          SELECT 1 FROM ${this.chunks} c WHERE c.scope=$1 AND c.ordinal=0 AND ${inScope} LIMIT 1`, params)
        return rowCount > 0
      },
      searchText: (query, limit) => this.rank(`visible AS (${visible}),`, inScope, params, query, limit),
      vectorGenerations: async (key, published) => {
        const { rows } = await this.read(`WITH visible AS (${visible})
          SELECT generation_id FROM visible WHERE index_key=$6${published ? ' OR generation_id=ANY($7::uuid[])' : ''}`,
          [...params, encodeCatalogText(key), ...(published ? [[...published]] : [])])
        return rows.map((row) => row.generation_id)
      },
      hitDocuments: async (keys) => {
        if (!keys.length) return new Map()
        const { rows } = await this.read(`WITH visible AS (${visible})
          SELECT c.generation_id,c.document_id FROM ${this.chunks} c
          WHERE c.scope=$1 AND c.chunk_id=ANY($6::text[]) AND ${inScope}`, [...params, keys])
        return new Map(rows.map((row) => [row.generation_id, row.document_id]))
      },
    }
  }

  search(generations, query, limit) {
    if (!generations.length) return []
    return this.rank('', 'c.generation_id = ANY($2::uuid[])', [this.scope, generations], query, limit)
  }
  async rank(cte, inScope, params, query, limit) {
    const words = [...new Set(terms(query))]
    if (!words.length) return []
    const termParam = '$' + (params.length + 1) + '::text[]'
    const limitParam = '$' + (params.length + 2)
    // Same authorized corpus, OR semantics and BM25 constants as lexicalSearch.
    // Statistics come from one narrow indexed row per generation. The GIN index
    // retrieves word matches without joining the body table.
    const { rows } = await this.read(`WITH ${cte} corpus AS MATERIALIZED (
        SELECT sum(generation_chunks)::float8 AS n,
          sum(generation_tokens)::float8 / nullif(sum(generation_chunks),0) AS mean
        FROM ${this.chunks} c WHERE c.scope = $1 AND ${inScope} AND ordinal = 0
      ), matches AS MATERIALIZED (
        SELECT chunk_id,token_count,term_freq FROM ${this.chunks} c
        WHERE c.scope = $1 AND ${inScope} AND term_freq ?| ${termParam}
      ), scores AS (
        SELECT chunk_id,token_count,(term_freq ->> word)::float8 AS tf,
          count(*) OVER (PARTITION BY word)::float8 AS df
        FROM matches CROSS JOIN unnest(${termParam}) AS words(word) WHERE term_freq ? word
      ) SELECT chunk_id AS key,
        sum(ln(1 + (n - df + 0.5) / (df + 0.5)) * tf * 2.2 /
          (tf + 1.2 * (0.25 + 0.75 * token_count / coalesce(nullif(mean,0),1))))::float8 AS score
      FROM scores CROSS JOIN corpus GROUP BY chunk_id ORDER BY score DESC, chunk_id COLLATE "C" LIMIT ${limitParam}`,
      [...params, words, limit])
    return rows
  }

  async parentKeys(keys) {
    if (!keys.length) return new Map()
    const { rows } = await this.read(`SELECT chunk_id,parent_chunk_id FROM ${this.chunks}
      WHERE scope=$1 AND chunk_id=ANY($2::text[]) AND parent_chunk_id IS NOT NULL
      AND split_part(parent_chunk_id,'/',1)=generation_id::text`, [this.scope, keys])
    return new Map(rows.map(r => [r.chunk_id, r.parent_chunk_id]))
  }
  async hydrate(keys) {
    if (!keys.length) return new Map()
    const { rows } = await this.read(`SELECT c.chunk_id,${sectionColumns} FROM ${this.chunks} c
      JOIN ${this.bodies} b USING (scope,chunk_id)
      WHERE c.scope = $1 AND c.chunk_id = ANY($2::text[])`, [this.scope, keys])
    return new Map(rows.map((r) => [r.chunk_id, section(r)]))
  }
}

function sameSections(copy, source) {
  return copy.length === source.length && copy.every((v, i) =>
    v.text === source[i].text && v.page === source[i].page && v.locator === source[i].locator && v.role === source[i].role && v.parentOrdinal === source[i].parentOrdinal && v.start === source[i].start && v.end === source[i].end)
}

const sectionColumns = `c.locator,c.page,c.chunk_role,c.parent_chunk_id,c.start_offset,c.end_offset,
  c.document_chunks,c.document_characters,c.chunk_characters,c.document_lines,c.start_line,c.end_line,b.body`

function section(row) {
  return { text: row.body, locator: JSON.parse(row.locator), ...(row.chunk_role ? { role: row.chunk_role } : {}),
    ...(row.start_offset != null ? { start: row.start_offset, end: row.end_offset } : {}),
    ...(row.document_chunks != null ? { stats: {
      totalChunks: row.document_chunks, totalCharacters: row.document_characters, chunkCharacters: row.chunk_characters,
      totalLines: row.document_lines, ...(row.start_line != null ? { startLine: row.start_line, endLine: row.end_line } : {}),
    } } : {}),
    ...(row.parent_chunk_id ? {parentOrdinal: Number(row.parent_chunk_id.split('/')[1])} : {}), ...(row.page === null ? {} : { page: row.page }) }
}
