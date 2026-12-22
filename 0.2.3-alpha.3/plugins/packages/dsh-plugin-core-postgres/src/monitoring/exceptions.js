// Keep the diagnostic projection separate from audit evidence and keyword
// matches. Only these normalized, server-approved fields may leave the list.
const severityByRecovery = new Map([['retrying','警告'],['recovered','提示'],['failed','错误']])
const keys = ['eventId','origin','severity','originalSeverity','recovery','causeId','requestId','traceId','spanId','parentSpanId',
  'runId','endReason','message','attempt','operationId','recoveredAt']

function metadata(event) {
  return Object.fromEntries(keys.filter(k=>event[k]!=null).map(k=>[k,event[k]]))
}

export function exceptionFields(event) {
  const data=metadata(event)
  if (!Object.keys(data).length) return '[]'
  data.causeId ||= data.eventId
  data.recovery ||= 'unknown'
  data.originalSeverity ??= data.severity
  data.severity = severityByRecovery.get(data.recovery) ?? data.severity
  return JSON.stringify([{exception:data}])
}

export async function recover(db, {owner,causeId,at,recovery='recovered'}) {
  if (!owner || !causeId || !Number.isSafeInteger(at) ||
      !severityByRecovery.has(recovery)) throw new TypeError('Invalid recovery')
  const patch={recovery,severity:severityByRecovery.get(recovery),changedAt:at}
  if (recovery==='recovered') patch.recoveredAt=at
  // The agent may finish after an out-of-order notification. A stale retry
  // must never undo an observed success or recreate a pruned exception.
  await db.transaction(client=>client.query(`UPDATE ${db.tables.failures}
    SET fields=jsonb_set(fields,'{0,exception}',fields#>'{0,exception}' || $4::jsonb)
    WHERE scope=$1 AND owner_id=$2 AND fields#>>'{0,exception,causeId}'=$3
      AND fields#>>'{0,exception,recovery}'<>'recovered'
      AND coalesce((fields#>>'{0,exception,changedAt}')::bigint,0)<=$5`,
  [db.scope,owner,causeId,JSON.stringify(patch),at]))
}

// A fault is identified only within its data space and owner. Prefer the
// original event even when an HTTP observer reported the failure first.
// Historical records lack a cause and must remain separate.
export async function listFailures(db, {fields,where,filters,category,selectedDay,search,pageSize,offset,
  origin='',severity='',recovery=''}) {
  const {rows:[result]}=await db.pool.query(`
    WITH candidates AS (
      SELECT ${fields},id,owner_id,elapsed_ms::float8 AS ms,body_bytes::float8 AS bytes,
        truncated AS limited,mime,(extract(epoch FROM occurred_at)*1000)::float8 AS at,
        fields#>'{0,exception}' AS meta,coalesce(fields#>>'{0,exception,causeId}',id::text) AS cause
      FROM ${db.tables.failures} WHERE ${where} AND ($8=0 OR day_no=$8)
    ), ranked AS (
      SELECT *,row_number() OVER chain AS seq,
        count(*) OVER chain AS affected,
        bool_or($9='' OR strpos(lower(concat_ws(' ',name,code,page,status,
          array_to_string(groups,' '),array_to_string(sources,' '),
          meta->>'eventId',meta->>'traceId',meta->>'requestId',meta->>'causeId',
          meta->>'spanId',meta->>'operationId',meta->>'message')),lower($9))>0) OVER chain AS matched,
        json_agg(json_build_object('origin',meta->>'origin','name',name,'code',code,'at',at))
          OVER (PARTITION BY owner_id,cause ORDER BY (meta->>'eventId'=cause) DESC NULLS LAST,at,id
            ROWS BETWEEN CURRENT ROW AND 19 FOLLOWING) AS "affectedCalls"
      FROM candidates
      WINDOW chain AS (PARTITION BY owner_id,cause ORDER BY (meta->>'eventId'=cause) DESC NULLS LAST,at,id
        ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING)
    ), filtered AS (
      SELECT id,day,flow,name,category,status,code,page,size,kinds,sources,groups,positions,ms,bytes,
        limited,mime,at,meta,affected,"affectedCalls"
      FROM ranked WHERE seq=1 AND matched AND ($7='' OR category=$7)
        AND ($12='' OR meta->>'origin'=$12) AND ($13='' OR meta->>'severity'=$13)
        AND ($14='' OR coalesce(meta->>'recovery','unknown')=$14)
    )
    SELECT (SELECT count(*)::float8 FROM filtered) AS count,
      coalesce(json_agg(p ORDER BY p.at DESC,p.id),'[]') AS failures
    FROM (SELECT * FROM filtered ORDER BY at DESC,id LIMIT $10 OFFSET $11) p`,
  [...filters,category,selectedDay,search,pageSize,offset,origin,severity,recovery])
  result.failures=result.failures.map(({meta,...row})=>({...row,...metadata(meta??{})}))
  return result
}
