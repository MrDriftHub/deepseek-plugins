import { claim } from './receipts.js'
import { exceptionFields } from './exceptions.js'
import { createHash } from 'node:crypto'

const digest = data => createHash('sha256').update(JSON.stringify(data)).digest('hex')
const columns = `scope,owner_id,day_no,session_hash,flow,source_name,category,http_status,error_code,page_kind,
  size_range,content_kinds,content_sources,matched_groups,matched_positions`
const values = '$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15'

// Reuse the activity report flag and full input/output ($25–27). A null read
// leaves both sides of the comparison out. Cache writes are already in input.
function modelUsageSql(tokens) {
  return `, model_usage AS (
    INSERT INTO ${tokens} AS t
      (scope,day_no,model_name,request_count,reported_count,cache_reported_count,cache_write_reported_count,
       input_tokens,output_tokens,cache_read_tokens,cache_miss_tokens,cache_write_tokens)
    SELECT scope,day_no,source_name,1,$25::bigint,($33::bigint IS NOT NULL)::int,($34::bigint IS NOT NULL)::int,
      $26::bigint,$27::bigint,coalesce($33,0),coalesce($26-$33,0),coalesce($34,0)
    FROM saved
    ON CONFLICT(scope,day_no,model_name) DO UPDATE SET
      request_count=t.request_count+1,reported_count=t.reported_count+excluded.reported_count,
      cache_reported_count=t.cache_reported_count+excluded.cache_reported_count,
      cache_write_reported_count=t.cache_write_reported_count+excluded.cache_write_reported_count,
      input_tokens=t.input_tokens+excluded.input_tokens,output_tokens=t.output_tokens+excluded.output_tokens,
      cache_read_tokens=t.cache_read_tokens+excluded.cache_read_tokens,
      cache_miss_tokens=t.cache_miss_tokens+excluded.cache_miss_tokens,
      cache_write_tokens=t.cache_write_tokens+excluded.cache_write_tokens
  )`
}

export async function record(db, event) {
  const {owner,day,sessionHash,flow,name,category,status,code,page,size,kinds,sources,groups,positions,
    at,ms,bytes,limited,record,usage,id,hit,detail,original,failureFields,limit} = event
  const model = event.scope === 'model'
  const request = model || event.scope === 'web'
  const args=[db.scope,owner,day,sessionHash,flow,name,category,status,code,page,size,kinds,sources,groups,positions]
  const {daily,failures,activity,tokens}=db.tables
  await db.transaction(async client=>{
    const fault=await claim(client,db,event)
    if (fault===null) return
    // SQL, background, server and plugin diagnostics have no request duration
    // or active user of their own. Keep them out of request/tool trends.
    if (!request && event.scope!=='tools') {
      if (fault) await client.query(`INSERT INTO ${activity} AS a
        (scope,owner_id,day_no,model,web,tools,errors,hits,reported,input_tokens,output_tokens)
        VALUES($1,$2,$3,0,0,0,1,0,0,0,0)
        ON CONFLICT(scope,day_no,owner_id) DO UPDATE SET errors=a.errors+1`,
      [db.scope,owner,day])
    } else await client.query(`WITH saved AS (
      INSERT INTO ${daily} AS d (${columns},bucket,event_count,timed_count,elapsed_ms,occurred_at,raw_fields,hit_details)
      VALUES (${values},$16,1,$17,$18,$19,$31::jsonb,$32::jsonb) ON CONFLICT(scope,owner_id,day_no,bucket)
      DO UPDATE SET event_count=d.event_count+1,timed_count=d.timed_count+$17,elapsed_ms=d.elapsed_ms+$18
      RETURNING scope,owner_id,day_no,source_name
    )${model?modelUsageSql(tokens):''}
    INSERT INTO ${activity} AS a
      (scope,owner_id,day_no,model,web,tools,errors,hits,reported,input_tokens,output_tokens,
       request_errors,request_ms,request_timed)
      SELECT scope,owner_id,day_no,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30 FROM saved
      ON CONFLICT(scope,day_no,owner_id) DO UPDATE SET
        model=a.model+excluded.model,web=a.web+excluded.web,tools=a.tools+excluded.tools,
        errors=a.errors+excluded.errors,hits=a.hits+excluded.hits,reported=a.reported+excluded.reported,
        input_tokens=a.input_tokens+excluded.input_tokens,output_tokens=a.output_tokens+excluded.output_tokens,
        request_errors=a.request_errors+excluded.request_errors,request_ms=a.request_ms+excluded.request_ms,
        request_timed=a.request_timed+excluded.request_timed`,
    [...args,groups.length?id:digest(args),Number(ms!==null),ms||0,groups.length?new Date(at):null,
      Number(model),Number(event.scope==='web'),Number(event.scope==='tools'),
      Number(fault),Number(groups.length>0),Number(!!usage),usage?.input??0,usage?.output??0,
      Number(request && !!category),request?ms??0:0,Number(request && ms!==null),
      hit && !category ? original : null,hit,...(model?[usage?.cacheRead??null,usage?.cacheWrite??null]:[])])
    if (!record || !category) return
    await client.query(`INSERT INTO ${failures} (${columns},id,occurred_at,elapsed_ms,body_bytes,truncated,mime,fields,raw_fields,hit_details)
      VALUES (${values},$16,$17,$18,$19,$20,$21,$22,$23::jsonb,$24::jsonb)`,
    [...args,id,new Date(at),ms,bytes,limited,event.mime||'',exceptionFields(event),failureFields,detail])
    await client.query(`DELETE FROM ${failures} WHERE scope=$1 AND owner_id=$2 AND id IN
      (SELECT id FROM ${failures} WHERE scope=$1 AND owner_id=$2 ORDER BY occurred_at DESC,id OFFSET $3)`,
    [db.scope,owner,limit])
  })
}
