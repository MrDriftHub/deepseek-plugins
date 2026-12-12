import { randomUUID } from 'node:crypto'
import { schema, upgradeSelection, upgradeStats } from './schema.js'
import { aggregate, groups } from '../reports/dashboard.js'
import { domainSpec, ensure } from '../protocol.js'

const scoreKinds = new Map([['全文分','text'],['向量分','vector'],['排序分','fusion'],['重排分','rerank']])
const errors = {
  unavailable: '期望文档不存在或已不可访问', timeout: '检索超时',
  index: '索引尚未就绪或检索配置已变更', search: '检索服务执行失败',
}
const configFields = ['embeddingModel','dimension','textCandidates','vectorCandidates','fusion','vectorWeight','rerankModel']
const fieldNames = `id, owner_id AS owner, query, expected_library_id AS "libraryId",
  expected_document_id AS "documentId", expected_text AS expected, revision,
  (extract(epoch FROM created_at)*1000)::float8 AS created`

export class PostgresStore {
  constructor(db) {
    this.db = db
    this.scope = db.namespace
    const names = ['questions','runs','run_libraries','results','hits','run_stats'].map(n => db.table('rag_eval_' + n))
    const [questions, runs, libraries, results, hits, stats] = names
    this.tables = { questions, runs, libraries, results, hits, stats }
  }
  read(sql, args) {
    return this.db.read(pool => pool.query(sql, [this.scope, ...args]))
  }
  async transaction(fn) {
    const client = await (await this.db.ownedPool()).connect()
    let discard = false
    const handle = () => { discard = true }
    client.on('error', handle)
    try {
      await client.query('BEGIN')
      await this.db.guardWrite(client)
      const result = await fn(client)
      await client.query('COMMIT')
      return result
    } catch (error) {
      await client.query('ROLLBACK').catch(() => { discard = true })
      throw error
    } finally {
      client.off('error', handle)
      client.release(discard)
    }
  }
  table(name) {
    if (name === 'runs') return this
    const { questions, runs, results, libraries } = this.tables
    const where = 'scope=$1 AND owner_id=$2 AND expected_library_id=ANY($3::uuid[])'
    return {
      existing: async ({ owner, libraryId }, id) => (await this.read(`SELECT query,expected_document_id AS "documentId"
        FROM ${questions} WHERE scope=$1 AND owner_id=$2 AND expected_library_id=$3 AND expected_document_id=$4`,
        [owner,libraryId,id])).rows,
      options: async (owner, ids, { keyword, page, pageSize }) => {
        const clause = where + ' AND strpos(lower(query),lower($4))>0'
        const params = [owner, ids, keyword]
        const total = (await this.read(`SELECT count(*)::int AS n FROM ${questions} WHERE ${clause}`, params)).rows[0].n
        page = Math.min(page, Math.max(1, Math.ceil(total / pageSize)))
        const items = (await this.read(`SELECT id, query, expected_library_id AS "libraryId", expected_document_id AS "documentId"
          FROM ${questions} WHERE ${clause} ORDER BY created_at DESC,id DESC LIMIT $5 OFFSET $6`,
          [...params, pageSize, (page-1)*pageSize])).rows
        return { items, page, pageSize, total }
      },
      documents: async (owner, ids) => (await this.read(`SELECT expected_library_id AS "libraryId",
        expected_document_id AS "documentId", count(*)::int AS count FROM ${questions}
        WHERE ${where} GROUP BY expected_library_id,expected_document_id`, [owner,ids])).rows,
      previous: async (owner, ids, input, revision) => {
        // Separate the small per-run version set from the full ID scan. Otherwise
        // a cold PostgreSQL planner may recompute a correlated aggregate per question.
        const history = await this.read(`WITH compatible AS MATERIALIZED (
          SELECT t.id FROM ${runs} t WHERE t.scope=$1 AND t.owner_id=$2
            AND t.retrieval_mode=$4 AND t.top_k=$5 AND t.config_revision=$6
            AND ARRAY(SELECT library_id FROM ${libraries} l WHERE l.scope=$1 AND l.run_id=t.id ORDER BY library_id)
              = ARRAY(SELECT unnest($3::uuid[]) ORDER BY 1)
        )
        SELECT r.question_id,r.question_revision,array_agg(DISTINCT r.source_generation) AS generations
          FROM compatible t JOIN ${results} r ON r.scope=$1 AND r.run_id=t.id AND r.status='success'
          WHERE r.source_generation IS NOT NULL GROUP BY r.question_id,r.question_revision`,
          [owner, ids, input.mode, input.limit, revision])
        const prior = new Map(history.rows.map(r => [r.question_id + '/' + r.question_revision, r.generations]))
        const { rows } = await this.read(`SELECT id,revision,expected_library_id AS "libraryId",
          expected_document_id AS "documentId" FROM ${questions} WHERE ${where}`, [owner,ids])
        for (const row of rows) row.previous = prior.get(row.id + '/' + row.revision)
        return rows
      },
      select: async (owner, ids, { seed, sampleSize, strategy, questionIds, documentIds }) => {
        const params = [owner, ids]
        let sql
        if (seed) {
          // Rank only IDs. Read the long reference passages after applying the limit.
          const stratified = strategy === 'stratified'
          sql = `WITH pool AS (
            SELECT id, expected_library_id AS lib, expected_document_id AS doc,
              md5($4::text || id::text) AS shuffle, count(*) OVER()::int AS eligible FROM ${questions} WHERE ${where}
          ), ordered AS (
            ${stratified ? `SELECT *, row_number() OVER (PARTITION BY lib ORDER BY doc_turn,shuffle) AS lib_turn FROM (
              SELECT *, row_number() OVER (PARTITION BY lib,doc ORDER BY shuffle) AS doc_turn FROM pool
            ) interleaved` : 'SELECT * FROM pool'}
          ), picked AS (
            SELECT id,eligible,row_number() OVER (ORDER BY ${stratified ? 'lib_turn,' : ''} shuffle) AS pos
            FROM ordered ORDER BY pos LIMIT $5
          )
          SELECT ${fieldNames},eligible FROM picked JOIN ${questions} USING (id)
          WHERE ${where} ORDER BY pos`
          params.push(seed, sampleSize)
        } else {
          sql = `SELECT ${fieldNames} FROM ${questions} WHERE ${where}`
          if (questionIds || documentIds) {
            sql += questionIds ? ' AND id=ANY($4::uuid[])' : ' AND expected_document_id=ANY($4::uuid[])'
            params.push(questionIds ?? documentIds)
          }
          sql += ' ORDER BY created_at DESC,id DESC'
        }
        const { rows } = await this.read(sql, params)
        return { rows, eligible: rows[0]?.eligible ?? rows.length }
      },
      counts: async ({ owner, libraries, libraryId }) => {
        const { rows } = await this.read(`SELECT expected_library_id AS id,count(*)::int AS n FROM ${questions}
          WHERE scope=$1 AND owner_id=$2 AND expected_library_id=ANY($3::uuid[]) GROUP BY expected_library_id`,
          [owner, libraryId ? [libraryId] : [...libraries.keys()]])
        return Object.fromEntries(rows.map(r => [r.id, r.n]))
      },
      list: async ({ owner, libraries, libraryId }) => (await this.read(`SELECT ${fieldNames} FROM ${questions}
        WHERE scope=$1 AND owner_id=$2 AND expected_library_id=ANY($3::uuid[]) ORDER BY created_at DESC,id DESC`,
        [owner, libraryId ? [libraryId] : [...libraries.keys()]])).rows,
      get: async (id, { owner }) => (await this.read(`SELECT ${fieldNames} FROM ${questions}
        WHERE scope=$1 AND owner_id=$2 AND id=$3`, [owner, id])).rows[0],
      addBatch: (questions, scope) => this.transaction(async c => {
        for (const q of questions) await this.insertQuestion(c, q)
        scope.signal.throwIfAborted()
        scope.check()
      }),
      put: (id, q, prev) => this.transaction(async c => {
        if (!prev) return this.insertQuestion(c, q)
        const result = await c.query(`UPDATE ${questions} SET query=$5,expected_library_id=$6,
          expected_document_id=$7,expected_text=$8,revision=$9,updated_at=now()
          WHERE scope=$1 AND owner_id=$2 AND id=$3 AND revision=$4`,
          [this.scope, q.owner, id, prev.revision, q.query, q.libraryId, q.documentId, q.expected, q.revision])
        ensure(result.rowCount, 409, 'conflict')
      }),
      delete: (id, { owner }, revision) => this.transaction(async c => {
        const result = await c.query(`DELETE FROM ${questions}
          WHERE scope=$1 AND owner_id=$2 AND id=$3 AND revision=$4`, [this.scope, owner, id, revision])
        ensure(result.rowCount, 409, 'conflict')
      }),
    }
  }
  insertQuestion(c, q) {
    return c.query(`INSERT INTO ${this.tables.questions}
      (scope,id,owner_id,query,expected_library_id,expected_document_id,expected_text,revision,created_at,updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9)`,
      [this.scope, q.id, q.owner, q.query, q.libraryId, q.documentId, q.expected, q.revision, new Date(q.created)])
  }
  async source(owner, id) {
    const { runs, libraries } = this.tables
    const task = (await this.read(`SELECT t.status,t.selection_mode AS strategy,t.sample_size AS requested,t.targeted,
      ARRAY(SELECT library_id FROM ${libraries} l WHERE l.scope=t.scope AND l.run_id=t.id ORDER BY position) AS ids
      FROM ${runs} t WHERE t.scope=$1 AND t.owner_id=$2 AND t.id=$3`, [owner,id])).rows[0]
    return task && { ...task, scope: { libraryIds: task.ids } }
  }
  async replay(owner, id, strategy) {
    const { runs, results } = this.tables
    const filter = { missed: "r.status='success' AND r.first_hit_rank IS NULL", retry: "r.status='error'",
      resume: "r.status='skipped'", repeat: 'true' }[strategy]
    return (await this.read(`SELECT r.question_id AS id, r.question_revision AS revision,r.query,
      r.expected_library_id AS "libraryId",r.expected_document_id AS "documentId",r.expected_text AS expected
      FROM ${runs} t JOIN ${results} r ON t.scope=r.scope AND t.id=r.run_id
      WHERE t.scope=$1 AND t.owner_id=$2 AND t.id=$3 AND ${filter} ORDER BY r.question_no`,[owner,id])).rows
  }
  async begin(run, questions, cfg) {
    try {
      await this.transaction(c => this.insertRun(c, run, questions, cfg))
    } catch (error) {
      ensure(error.constraint !== 'rag_eval_one_active', 409, 'busy')
      throw error
    }
  }
  async insertRun(c, run, questions, cfg) {
    const { runs, libraries, results } = this.tables
    const { kind, libraryIds } = run.scope ?? { kind: 'selected', libraryIds: [run.libraryId] }
    const snapshot = { rerank: run.rerank, libraryId: run.libraryId }
    if (!cfg) snapshot.legacyTotal = run.total
    else for (const key of configFields) if (['string','number'].includes(typeof cfg[key])) snapshot[key] = cfg[key]
    await c.query(`INSERT INTO ${runs}
      (scope,id,owner_id,scope_mode,retrieval_mode,top_k,config_revision,config_snapshot,status,started_at,
       selection_mode,sample_size,eligible_count,sample_seed,source_run_id,targeted)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'running',$9,$10,$11,$12,$13,$14,$15)`,
      [this.scope, run.id, run.owner, kind, run.mode, run.limit, cfg?.revision ?? run.configRevision, snapshot, new Date(run.started),
       run.strategy ?? 'full', run.requested, run.eligible, run.seed, run.sourceRunId, !!run.targeted])
    await c.query(`INSERT INTO ${libraries} (scope,run_id,library_id,position)
      SELECT $1,$2,id,pos FROM unnest($3::uuid[]) WITH ORDINALITY AS x(id,pos)`, [this.scope, run.id, libraryIds])
    for (let start = 0; start < questions.length; start += 250) {
      const snapshots = questions.slice(start,start+250).map((q, i) => ({ n: start + i + 1, id: q.id ?? q.questionId, rev: q.revision ?? q.questionRevision,
        query: q.query, lib: q.libraryId ?? run.libraryId, doc: q.documentId, expected: q.expected }))
      const inserted = await c.query(`INSERT INTO ${results}
        (scope,run_id,question_no,question_id,question_revision,query,expected_library_id,expected_document_id,expected_text,status)
        SELECT $1,$2,n,id,rev,query,lib,doc,expected,'pending'
        FROM jsonb_to_recordset($3::jsonb) AS q(n int,id uuid,rev uuid,query text,lib uuid,doc uuid,expected text)`,
        [this.scope, run.id, JSON.stringify(snapshots)])
      ensure(inserted.rowCount === snapshots.length, 503, 'unavailable')
    }
  }
  running(id, no) {
    return this.transaction(async c => {
      const changed = await c.query(`UPDATE ${this.tables.results} SET status='running'
        WHERE scope=$1 AND run_id=$2 AND question_no=$3 AND status='pending'`, [this.scope, id, no])
      ensure(changed.rowCount, 409, 'gone')
    })
  }
  record(run, no, row, raw) {
    return this.transaction(c => this.writeRow(c, run, no, row, raw))
  }
  async writeRow(c, run, no, row, raw) {
    const { hits, results } = this.tables
    const ids = [this.scope, run.id, no]
    const refs = row.hits.map((ref, i) => {
      const hit = raw?.results[i]
      const chunk = hit?.chunkId ?? ref.chunkId
      return { rank: i + 1, lib: ref.libraryId ?? run.libraryId, doc: ref.documentId,
        generation: /^[0-9a-f-]{36}\//i.test(chunk) ? chunk.split('/')[0] : null, chunk,
        parent: hit?.parentChunkId, score: hit?.score, kind: scoreKinds.get(hit?.scoreKind) }
    })
    ensure(refs.length <= run.limit && (!row.rank || refs[row.rank - 1]), 503, 'unavailable')
    if (refs.length) await c.query(`INSERT INTO ${hits}
      (scope,run_id,question_no,rank_no,library_id,document_id,generation_id,chunk_id,parent_chunk_id,score,score_kind)
      SELECT $1,$2,$3,rank,lib,doc,generation,chunk,parent,score,kind FROM jsonb_to_recordset($4::jsonb)
        AS h(rank int,lib uuid,doc uuid,generation uuid,chunk text,parent text,score float8,kind text)`,
      [...ids, JSON.stringify(refs)])
    const source = raw && row.rank ? (refs[row.rank - 1].parent === row.hits[row.rank - 1].chunkId ? 'parent' : 'chunk') : null
    const stage = row.error === 'unavailable' ? 'document' : row.error ? 'search' : null
    const result = await c.query(`UPDATE ${results} SET status=$4,request_id=$5,first_hit_rank=$6,match_source=$7,
      duration_ms=$8,degraded_stages=$9,error_stage=$10,error_code=$11,error_message=$12,source_generation=$13
      WHERE scope=$1 AND run_id=$2 AND question_no=$3 AND status IN ('running','pending')`,
      [...ids, row.error ? 'error' : 'success', raw?.requestId, row.rank || null, source,
        stage === 'document' ? null : row.ms, row.degraded, stage, row.error, errors[row.error], row.sourceGeneration])
    ensure(result.rowCount, 409, 'gone')
  }
  finish(run) {
    return this.transaction(c => this.finalize(c, run))
  }
  async finalize(c, run, legacy = false) {
    const { runs, results, stats, hits } = this.tables
    const ids = [this.scope, run.id]
    const stop = run.stopCode ?? (['completed','partial'].includes(run.status) ? null : run.status)
    const saved = await c.query(`UPDATE ${runs} SET status=$3,stop_code=$4,finished_at=$5
      WHERE scope=$1 AND id=$2 AND status='running' AND owner_id=$6`,
      [...ids, run.status, stop, legacy ? null : new Date(), run.owner])
    ensure(saved.rowCount, 409, 'gone')
    await c.query(`UPDATE ${results} SET status='skipped' WHERE scope=$1 AND run_id=$2 AND status IN ('pending','running')`, ids)
    // Rebuild from persisted rows. Reduce the hit set to one presence flag and one
    // document match flag per question so multiple hits never multiply a count.
    const { rows } = await c.query(`SELECT r.expected_library_id AS "libraryId",r.expected_document_id AS "documentId",
      r.status='skipped' AS skipped,r.status='error' AS error,r.first_hit_rank AS rank,r.duration_ms AS ms,
      EXISTS(SELECT 1 FROM ${hits} h WHERE h.scope=r.scope AND h.run_id=r.run_id AND h.question_no=r.question_no) AS any_hit,
      EXISTS(SELECT 1 FROM ${hits} h WHERE h.scope=r.scope AND h.run_id=r.run_id AND h.question_no=r.question_no
        AND h.library_id=r.expected_library_id AND h.document_id=r.expected_document_id) AS found
      FROM ${results} r WHERE r.scope=$1 AND r.run_id=$2`, ids)
    await c.query(`DELETE FROM ${stats} WHERE scope=$1 AND run_id=$2`, ids)
    for (const b of groups({ ...run, rows })) {
      ensure(b.ranks.length === run.limit && b.ranks.reduce((a,n) => a+n, 0) === b.hits, 503, 'unavailable')
      await c.query(`INSERT INTO ${stats} (scope,run_id,expected_library_id,total_count,evaluated_count,error_count,
        skipped_count,hit_count,first_rank_counts,duration_sum_ms,in_scope_count,returned_count,
        document_hit_count) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [...ids, b.libraryId, b.evaluated + b.errors + b.skipped, b.evaluated, b.errors, b.skipped, b.hits,
          b.ranks, b.duration, b.inScope, b.returned, b.documentHits])
    }
  }
  // Summaries must not materialize each question's text or its Top K rows
  // on every poll. Drill down to the requested page only.
  async history(owner, id, active = false) {
    const { runs, libraries, results } = this.tables
    const { rows } = await this.read(`SELECT t.id,t.owner_id AS owner,t.scope_mode AS kind,t.retrieval_mode AS mode,
      t.selection_mode AS strategy,t.eligible_count AS eligible,t.sample_size AS requested,t.source_run_id AS "sourceRunId",t.targeted,
      t.top_k AS "limit",t.config_snapshot AS config,t.status,(extract(epoch FROM t.started_at)*1000)::float8 AS started,
      ARRAY(SELECT library_id FROM ${libraries} l WHERE l.scope=t.scope AND l.run_id=t.id ORDER BY position) AS libs,
      (SELECT json_build_object('total',count(*),'done',count(*) FILTER(WHERE r.status IN ('success','error')),
        'hits',count(r.first_hit_rank),'errors',count(*) FILTER(WHERE r.status='error'),
        'duration',coalesce(sum(r.duration_ms) FILTER(WHERE r.status='success'),0),
        'degraded',count(*) FILTER(WHERE r.status='success' AND cardinality(r.degraded_stages)>0))
        FROM ${results} r WHERE r.scope=t.scope AND r.run_id=t.id) AS tally
      FROM ${runs} t WHERE t.scope=$1 AND (${active ? "t.status='running'" : 't.owner_id=$2'})
        ${id ? 'AND t.id=$3' : ''} ORDER BY started_at DESC,t.id DESC`, active ? [] : id ? [owner,id] : [owner])
    return rows.map(({ config, kind, libs, tally, ...task }) => ({
      ...task, rerank: config.rerank, libraryId: config.libraryId, total: config.legacyTotal ?? tally.total,
      scope: { kind, libraryIds: libs }, rows: [], tally,
    }))
  }
  async page(scope, input, task, names) {
    const { runs, questions, results, hits } = this.tables
    const allowed = scope.libraryId && !task ? [scope.libraryId] : [...scope.libraries.keys()]
    const params = [scope.owner, allowed]
    const visible = 'expected_library_id=ANY($3::uuid[])'
    let from
    if (!task) from = `FROM ${questions} WHERE scope=$1 AND owner_id=$2 AND ${visible}`
    else {
      params.push(task.id)
      from = `FROM ${results} r WHERE r.scope=$1 AND r.run_id=$4 AND r.status IN ('success','error')
        AND EXISTS(SELECT 1 FROM ${runs} t WHERE t.scope=r.scope AND t.id=r.run_id AND t.owner_id=$2)
        AND ($3::uuid[] IS NOT NULL)`
      if (input.filter === 'miss') from += " AND r.status='success' AND r.first_hit_rank IS NULL"
      if (input.filter === 'error') from += " AND r.status='error'"
    }
    if (input.keyword) {
      const refs = await this.read(`SELECT DISTINCT expected_library_id AS "libraryId",expected_document_id AS "documentId"
        ${from} AND ${visible}`, params)
      const docs = await names(scope, refs.rows)
      const matching = [...docs].filter(([, name]) => name.toLowerCase().includes(input.keyword.toLowerCase())).map(([key]) => key)
      const k = params.push(input.keyword) + 1
      const keys = params.push(matching) + 1
      from += ` AND ${visible} AND (strpos(lower(query),lower($${k}))>0 OR strpos(lower(expected_text),lower($${k}))>0
        OR expected_library_id::text||'/'||expected_document_id::text=ANY($${keys}::text[]))`
    }
    const total = (await this.read(`SELECT count(*)::int AS n ${from}`, params)).rows[0].n
    const detail = input.action === 'detail'
    const pageSize = detail ? 1 : input.pageSize
    const page = detail ? input.index + 1 : Math.min(input.page, Math.max(1, Math.ceil(total / pageSize)))
    if (detail) ensure(input.index < total, 404, 'gone')
    const fields = task ? `r.query,r.expected_library_id AS "libraryId",r.expected_document_id AS "documentId",
      r.expected_text AS expected,coalesce(r.first_hit_rank,0) AS rank,coalesce(r.duration_ms,0) AS ms,
      r.error_code AS error,r.degraded_stages AS degraded, ${detail ? `coalesce((SELECT jsonb_agg(jsonb_build_object(
        'libraryId',h.library_id,'documentId',h.document_id,'chunkId',CASE WHEN h.rank_no=r.first_hit_rank
        AND r.match_source='parent' THEN h.parent_chunk_id ELSE h.chunk_id END) ORDER BY h.rank_no) FROM ${hits} h
        WHERE h.scope=r.scope AND h.run_id=r.run_id AND h.question_no=r.question_no),'[]')` : "'[]'::jsonb"} AS hits` : fieldNames
    const items = (await this.read(`SELECT ${fields} ${from} ORDER BY ${task ? 'r.question_no' : 'created_at DESC,id DESC'}
      LIMIT $${params.length+2} OFFSET $${params.length+3}`, [...params, pageSize, (page-1)*pageSize])).rows
    return { items, page, pageSize, total }
  }
  list({ owner }) { return this.history(owner) }
  async get(id, { owner }) { return (await this.history(owner, id))[0] }
  async recover() {
    for (const run of await this.history(null, null, true))
      await this.finish({ ...run, status: 'interrupted', stopCode: 'restart' })
  }
  delete(id, { owner }) {
    return this.transaction(async c => {
      const result = await c.query(`DELETE FROM ${this.tables.runs}
        WHERE scope=$1 AND id=$2 AND owner_id=$3 AND status<>'running'`, [this.scope, id, owner])
      ensure(result.rowCount, 409, 'busy')
    })
  }
  async dashboard(scope, input, range) {
    const { runs, stats, results } = this.tables
    const allowed = [...scope.libraries.keys()]
    const { rows: [data] } = await this.read(`WITH visible AS (
        SELECT id,top_k,retrieval_mode,started_at FROM ${runs}
        WHERE scope=$1 AND owner_id=$2 AND NOT targeted AND status IN ('completed','partial')
      ), chosen AS (
        SELECT * FROM visible WHERE started_at>=$4 AND started_at<$5 AND ($6::int IS NULL OR top_k=$6)
      )
      SELECT ARRAY(SELECT DISTINCT top_k FROM visible v JOIN ${stats} s ON s.scope=$1 AND s.run_id=v.id
        WHERE s.expected_library_id=ANY($3::uuid[])) AS limits,
      (SELECT json_agg(b) FROM (
        SELECT s.run_id AS "runId",s.expected_library_id AS "libraryId",v.retrieval_mode AS mode,
          extract(epoch FROM v.started_at)*1000 AS started,s.evaluated_count AS evaluated,s.hit_count AS hits,
          s.first_rank_counts AS ranks,s.duration_sum_ms AS duration,s.error_count AS errors,s.skipped_count AS skipped,
          s.in_scope_count AS "inScope",s.returned_count AS returned,s.document_hit_count AS "documentHits"
        FROM chosen v JOIN ${stats} s ON s.scope=$1 AND s.run_id=v.id WHERE s.expected_library_id=ANY($7::uuid[])
      ) b) AS items,
      (SELECT json_agg(f) FROM (
        SELECT min(r.query) AS query,r.expected_library_id AS "libraryId",count(*) AS count
        FROM chosen v JOIN ${results} r ON r.scope=$1 AND r.run_id=v.id
        WHERE r.expected_library_id=ANY($7::uuid[]) AND r.status='success' AND r.first_hit_rank IS NOT NULL
          AND r.question_id IS NOT NULL AND r.question_revision IS NOT NULL
        GROUP BY r.question_id,r.question_revision,r.expected_library_id
        ORDER BY count(*) DESC,max(v.started_at) DESC,r.question_id,r.question_revision LIMIT 5
      ) f) AS frequent`, [scope.owner, allowed, new Date(range.start), new Date(range.end), input.limit,
        scope.libraryId ? [scope.libraryId] : allowed])
    return aggregate(scope, range.dates, data.items || [], data.frequent || [], data.limits, !!data.limits.length)
  }
  async initialize(domain, settings) {
    const globals = this.db.table('kv_globals')
    const exists = await this.db.read(pool => pool.query('SELECT to_regclass($1) AS name', [globals]))
    if (!exists.rows[0].name) return false
    const route = `SELECT value FROM ${globals} WHERE namespace=$1 AND unit='ui_rag_eval'`
    const check = record => record && JSON.parse(record.value).routeToken === settings.routeToken
    if (!check((await this.read(route, [])).rows[0])) return false
    await this.transaction(async c => {
      ensure(check((await c.query(route + ' FOR UPDATE', [this.scope])).rows[0]), 503, 'unavailable')
      if (!settings.relational) await c.query(schema(this.tables))
      await upgradeStats(c, this.tables.stats)
      await upgradeSelection(c, this.tables)
      if (settings.relational) {
        for (const table of Object.values(this.tables)) await c.query(`SELECT scope FROM ${table} LIMIT 0`)
        return
      }
      // V1 omitted some identifiers and unexecuted questions. Never invent them.
      for (const [, q] of domain.table('questions').entries()) await this.insertQuestion(c, q)
      for (const [, run] of domain.table('runs').entries()) {
        await this.insertRun(c, run, run.rows)
        for (const [i, row] of run.rows.entries()) await this.writeRow(c, run, i + 1, row)
        const status = run.status === 'running' ? 'interrupted' : run.status
        await this.finalize(c, { ...run, status }, true)
      }
      for (const name of ['questions','runs']) {
        const count = await c.query(`SELECT count(*)::int AS n FROM ${this.tables[name]} WHERE scope=$1`, [this.scope])
        ensure(count.rows[0].n === [...domain.table(name).entries()].length, 503, 'unavailable')
      }
      await c.query(`UPDATE ${globals} SET value=$2 WHERE namespace=$1 AND unit='ui_rag_eval'`,
        [this.scope, JSON.stringify({ ...settings, relational: true })])
    })
    if (!settings.relational) await domain.global.set({ ...settings, relational: true })
    return true
  }
}

// An available Postgres service need not own this domain. Confirm routing using
// a nonce and fail closed if a migrated domain loses its provider.
export async function openStore(storage, db) {
  const domain = await storage.open(domainSpec)
  try {
    const settings = domain.global?.get() ?? {}
    if (db && domain.global) {
      const current = { ...settings, routeToken: randomUUID() }
      await domain.global.set(current)
      const store = new PostgresStore(db)
      if (await store.initialize(domain, current)) {
        store.close = () => domain.close()
        return store
      }
    }
    ensure(!settings.relational, 503, 'unavailable')
    return domain
  } catch (error) {
    await domain.close()
    throw error
  }
}
