import { installMissing } from './schema.js'

// This append-only stream has its own lifetime. Monitoring sample pruning and
// changing collection preferences must never delete audit entries.
const table = db => db.source.table('monitoring_audit')

export async function prepareAudit(client, db) {
  const events = table(db)
  await installMissing(client, {
    [events]: `CREATE TABLE IF NOT EXISTS ${events} (
      scope uuid NOT NULL,
      id bigint GENERATED ALWAYS AS IDENTITY,
      occurred_at timestamptz NOT NULL,
      request_id uuid NOT NULL,
      action text NOT NULL,
      category text NOT NULL,
      outcome text NOT NULL CHECK (outcome IN ('success','failure','deny')),
      payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
      PRIMARY KEY (scope,id)
    )`,
    [db.source.table('monitoring_audit_event')]:
      `CREATE UNIQUE INDEX IF NOT EXISTS monitoring_audit_event ON ${events} (scope,(payload->>'eventId'))
        WHERE payload->>'eventId' IS NOT NULL`,
    [db.source.table('monitoring_audit_trace')]:
      `CREATE INDEX IF NOT EXISTS monitoring_audit_trace ON ${events} (scope,(payload->>'traceId'),id)
        WHERE payload ? 'traceId'`,
    [db.source.table('monitoring_audit_requests')]:
      `CREATE INDEX IF NOT EXISTS monitoring_audit_requests ON ${events} (scope,request_id)`,
    [db.source.table('monitoring_audit_categories')]:
      `CREATE INDEX IF NOT EXISTS monitoring_audit_categories ON ${events} (scope,category,id DESC)`,
    [db.source.table('monitoring_audit_results')]:
      `CREATE INDEX IF NOT EXISTS monitoring_audit_results ON ${events} (scope,outcome,id DESC)`,
  })
}

const fields = `id::text AS id, (extract(epoch FROM occurred_at) * 1000)::bigint::text AS at,
  request_id AS "requestId", action, category, outcome`

function record({payload, at, ...metadata}) {
  // JS integers cannot represent every sequence value. Keep cursor ids as text.
  return {...payload, ...metadata, at: Number(at)}
}

export function auditRepository(db) {
  return Object.freeze({
    async append({at, requestId, action, category, outcome, ...payload}) {
      await db.transaction(client => client.query(`INSERT INTO ${table(db)}
        (scope,occurred_at,request_id,action,category,outcome,payload)
        VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)
        ON CONFLICT (scope,(payload->>'eventId')) WHERE payload->>'eventId' IS NOT NULL DO NOTHING`,
      [db.scope, new Date(at), requestId, action, category, outcome, JSON.stringify(payload)]))
    },
    async list({search, result, category, pageSize, offset, actorType='', days=0, relatedSession=''}) {
      const match = `scope=$1 AND ($2='' OR outcome=$2) AND ($3='' OR category=$3)
        AND ($7='' OR coalesce(payload->>'actorType','unknown')=$7)
        AND ($8::int=0 OR occurred_at >= now() - $8::int * interval '24 hours')
        AND (CASE WHEN $9<>'' THEN
          (payload#>>'{details,parentSessionId}'=$9 AND payload#>>'{details,parentCallId}'=$4) OR
          (payload#>>'{details,rootSessionId}'=$9 AND payload#>>'{details,promptId}'=$4) OR
          payload#>>'{details,sessionId}'=$9 AND (
            $4 IN (payload#>>'{details,callId}',payload#>>'{details,rootCallId}',payload#>>'{details,promptId}')
            OR (payload#>'{details,callIds}') ? $4 OR (payload#>'{details,inputCallIds}') ? $4)
        ELSE $4='' OR position(lower($4) IN lower(concat_ws(' ',
          action, request_id::text, payload->>'eventId', payload->>'traceId', payload->>'causeId',
          payload->>'spanId', payload->>'operationId', payload->>'endReason', payload->>'label', payload->>'actorId', payload->>'actorName',
          payload->>'targetType', payload->>'targetId', payload->>'targetName', payload->>'source',
          payload->>'path', payload->>'ip', payload#>>'{details,sessionId}',
          payload#>>'{details,rootSessionId}', payload#>>'{details,parentSessionId}', payload#>>'{details,parentCallId}',
          payload#>>'{details,runId}', payload#>>'{details,taskId}', payload#>>'{details,agentName}',
          payload#>>'{details,operation}', payload#>>'{details,resource}', payload#>>'{details,code}',
          payload#>>'{details,promptId}', payload#>>'{details,rootCallId}',
          payload#>>'{details,callId}', payload#>>'{details,callIds}', payload#>>'{details,inputCallIds}',
          payload#>>'{evidence,sql,text}', CASE WHEN category='conversation' THEN payload#>>'{evidence,request,text}' END,
          CASE WHEN category='conversation' THEN payload#>>'{evidence,response,text}' END))) > 0 END)`
      // Count and page use the same snapshot, including beyond the last page.
      const {rows} = await db.pool.query(`
        SELECT totals.total, page.* FROM
          (SELECT count(*) AS total FROM ${table(db)} WHERE ${match}) totals
        LEFT JOIN (
          SELECT ${fields}, payload - 'details' - 'error' - 'evidence' AS payload
          FROM ${table(db)} e WHERE ${match} ORDER BY e.id DESC LIMIT $5 OFFSET $6
        ) page ON TRUE ORDER BY page.id::bigint DESC`,
      [db.scope, result, category, search, pageSize, offset, actorType, days, relatedSession])
      return {count: Number(rows[0].total), rows: rows.filter(row => row.id != null).map(({total, ...row}) => record(row))}
    },
    async get(id) {
      const {rows} = await db.pool.query(`SELECT ${fields}, payload FROM ${table(db)}
        WHERE scope=$1 AND id=$2`, [db.scope, id])
      return rows[0] && record(rows[0])
    },
    // Scope and trace are both derived on the server. Keep question text,
    // rows and tool outputs out of the index response. Load them on demand.
    async trace(traceId) {
      const {rows}=await db.pool.query(`SELECT ${fields}, payload - 'evidence' - 'error' AS payload
        FROM ${table(db)} e WHERE scope=$1 AND payload ? 'traceId' AND payload->>'traceId'=$2
        ORDER BY e.id`,[db.scope,traceId])
      return rows.map(record)
    },
    async traceBatch(traceId,after,until) {
      const {rows}=await db.pool.query(`SELECT ${fields}, payload FROM ${table(db)} e
        WHERE scope=$1 AND payload ? 'traceId' AND payload->>'traceId'=$2
          AND e.id>$3 AND e.id<=$4 ORDER BY e.id LIMIT 8`,[db.scope,traceId,after,until])
      return rows.map(record)
    },
    async batch(before) {
      // Cursor pagination excludes events arriving while a download is running.
      const {rows} = await db.pool.query(`SELECT ${fields}, payload FROM ${table(db)} e
        WHERE scope=$1 AND ($2::bigint IS NULL OR e.id<$2) ORDER BY e.id DESC LIMIT 128`,
      [db.scope, before ?? null])
      return rows.map(record)
    },
  })
}
