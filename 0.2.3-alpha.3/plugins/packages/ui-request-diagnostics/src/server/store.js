import { z } from 'zod'
import { createHash, randomUUID } from 'node:crypto'
import { day, lines, positions, scopes, sizeLabel } from '../inspect.js'
import { details, rawFields } from './details.js'

const clean = n => z.string().trim().min(1).max(n).refine(x => x.isWellFormed() && !/[\u0000-\u0008\n\r]/.test(x))
export const groupName = clean(32)
const group = z.strictObject({
  name: groupName, words: z.array(clean(512)).min(1).max(64).transform(a => lines(a.join('\n'))),
  replacements: z.array(z.strictObject({phrase:clean(512),replacement:clean(512)})).max(64).optional(),
  scope: z.array(z.enum(positions)).min(1).max(5), enabled: z.boolean(),
}).transform(({replacements,...g},ctx)=>{
  if (!replacements?.length) return g
  const words=new Set(g.words)
  const values=new Map()
  for (const {phrase,replacement} of replacements) {
    if (!g.scope.includes('请求体') || !words.has(phrase) || (values.has(phrase) && values.get(phrase)!==replacement)) {
      ctx.addIssue({code:'custom',path:['replacements'],message:'替换值须对应请求体分组内唯一的检测内容'})
      return z.NEVER
    }
    values.set(phrase,replacement)
  }
  // Keep the original spelling and line order so the stored pair is independent of DB collation.
  return {...g,replacements:g.words.flatMap(phrase=>{
    const replacement=values.get(phrase)
    return replacement ? [{phrase,replacement}] : []
  })}
})
export const config = z.strictObject({
  model: z.boolean(), web: z.boolean(), tools: z.boolean(), record: z.boolean(), check: z.boolean(),
  length: z.union([0,128,256,512].map(n => z.literal(n))),
  keep: z.union([1,3,7,14].map(n => z.literal(n))),
  roll: z.union([14,30,90].map(n => z.literal(n))),
  rules: z.array(group).max(24),
}).refine(c => {
  if (new Set(c.rules.map(g => g.name.toLowerCase())).size !== c.rules.length ||
      c.rules.reduce((n,g) => n + g.words.length, 0) > 256) return false
  const values=new Map()
  for (const g of c.rules) {
    if (!g.enabled) continue
    for (const {phrase,replacement} of g.replacements ?? []) {
      if (values.has(phrase) && values.get(phrase)!==replacement) return false
      values.set(phrase,replacement)
    }
  }
  // Preserve the v1 budget for existing rules. Mappings have their own per-line limit.
  const rules=c.rules.map(({replacements,...g})=>g)
  return JSON.stringify({...c,rules}).length <= 32000
})

export const defaults = {
  model: true, web: true, tools: true, check: true, record: true, length: 0, keep: 14, roll: 90,
  rules: [],
}

const digest = data => createHash('sha256').update(JSON.stringify(data)).digest('hex')
const limit = 1500
// A reserved settings key, never taken from the caller. Only event rows retain ownership.
export const globalOwner = '@monitor'
const initial = { revision:'initial', value:defaults }
const columns = `scope,owner_id,day_no,session_hash,flow,source_name,category,http_status,error_code,page_kind,
  size_range,content_kinds,content_sources,matched_groups,matched_positions`
const values = '$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15'
const fields = `day_no AS day,flow,source_name AS name,category,http_status AS status,error_code AS code,
  page_kind AS page,size_range AS size,content_kinds AS kinds,content_sources AS sources,
  matched_groups AS groups,matched_positions AS positions`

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

class Store {
  constructor(connections,warn) {
    this.routes=connections
    this.warn=warn
    this.settings=initial
    this.pending=Promise.resolve()
    this.metrics={pending:0,dropped:0,failed:0}
    this.closed=false
  }
  get db() { return this.routes.db }
  get() { return this.settings }
  async restore() {
    if (!this.db) return
    const {scope,tables:{settings,groups,patterns}}=this.db
    const {rows}=await this.db.pool.query(`SELECT s.revision,s.model,s.web,s.tools,s.record,
      s.check_html AS check,0 AS length,s.keep_days AS keep,s.roll_days AS roll,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('name',g.name,'enabled',g.enabled,'scope',g.positions,
          'words',lines.words,'replacements',lines.replacements) ORDER BY g.group_no)
        FROM ${groups} g CROSS JOIN LATERAL (
          SELECT jsonb_agg(p.phrase ORDER BY p.line_no) AS words,
            COALESCE(jsonb_agg(jsonb_build_object('phrase',p.phrase,'replacement',p.replacement)
              ORDER BY p.line_no) FILTER (WHERE p.replacement IS NOT NULL),'[]') AS replacements
          FROM ${patterns} p WHERE p.scope=g.scope AND p.owner_id=g.owner_id AND p.group_no=g.group_no
        ) lines WHERE g.scope=s.scope AND g.owner_id=s.owner_id),'[]') AS rules
      FROM ${settings} s WHERE s.scope=$1 AND s.owner_id=$2`,[scope,globalOwner])
    const {revision,...value}=rows[0] ?? {}
    this.settings=revision ? {revision,value:config.parse(value)} : initial
    await this.prune()
  }
  enqueue(task) {
    if (this.closed) return Promise.resolve()
    const result=this.pending.then(task)
    this.pending=result.catch(()=>this.warn('监控中心操作未完成'))
    return result
  }
  save(revision,value,format,authorized=()=>true) {
    const owner=globalOwner
    return this.enqueue(async()=>{
      const current=this.get()
      if (!authorized() || !this.db || current.revision!==revision) return null
      if (format!==2 && current.value.rules.some(g=>g.replacements?.length)) return null
      const {scope,tables:{settings,groups,patterns}}=this.db
      const next={revision:randomUUID(),value}
      await this.db.transaction(async client=>{
        const result=await client.query(`INSERT INTO ${settings} AS s
          (scope,owner_id,revision,model,web,tools,record,check_html,fragment_length,keep_days,roll_days)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
          ON CONFLICT(scope,owner_id) DO UPDATE SET revision=$3,model=$4,web=$5,tools=$6,
            record=$7,check_html=$8,fragment_length=$9,keep_days=$10,roll_days=$11,updated_at=now()
          WHERE s.revision::text=$12`,
        [scope,owner,next.revision,value.model,value.web,value.tools,value.record,value.check,
          value.length,value.keep,value.roll,revision])
        if (!result.rowCount) throw new Error('Stale settings')
        await client.query(`DELETE FROM ${groups} WHERE scope=$1 AND owner_id=$2`,[scope,owner])
        const args=[scope,owner,JSON.stringify(value.rules)]
        await client.query(`INSERT INTO ${groups}(scope,owner_id,group_no,name,positions,enabled)
          SELECT $1,$2,n,item->>'name',ARRAY(SELECT jsonb_array_elements_text(item->'scope')),(item->>'enabled')::boolean
          FROM jsonb_array_elements($3::jsonb) WITH ORDINALITY AS g(item,n)`,args)
        await client.query(`INSERT INTO ${patterns}(scope,owner_id,group_no,line_no,phrase,replacement)
          SELECT $1,$2,g.n,p.n,p.phrase,r.item->>'replacement'
          FROM jsonb_array_elements($3::jsonb) WITH ORDINALITY AS g(item,n)
          CROSS JOIN LATERAL jsonb_array_elements_text(g.item->'words') WITH ORDINALITY AS p(phrase,n)
          LEFT JOIN LATERAL jsonb_array_elements(g.item->'replacements') AS r(item)
            ON (r.item->>'phrase') COLLATE "C" = p.phrase`,args)
        if (value.keep<current.value.keep || value.roll<current.value.roll) await this.cleanup(client)
        if (!authorized()) throw new Error('Permission changed')
      })
      this.settings=next
      return next
    })
  }
  record(owner,settings,event) {
    if (this.closed || !this.db || !settings.value[event.scope]) return
    // Bound queued observations only. Settings, cleanup and shutdown still run under load.
    const metrics=this.metrics
    if (metrics.pending>=2048) {
      if (!metrics.dropped++) this.warn('监控写入队列已满，部分事件未记录')
      return false
    }
    const {rules,record}=settings.value
    const {hits,matches,kinds,sources,limited}=event.scan
    const {at,ms=null,bytes=null,category=''}=event
    const args=[this.db.scope,owner,day(at),event.session?digest([owner,event.session]).slice(0,16):'',
      scopes[['model','web','tools'].indexOf(event.scope)],event.name,category,event.status||0,event.code||'',
      event.page||'',sizeLabel(bytes),kinds,sources,hits.map(i=>rules[i].name),matches.map(i=>positions[i])]
    const model=event.scope==='model'
    const usage=model ? event.usage : undefined
    const request=record && category && event.request
    const detail=details(event,rules,record) ?? (request ? {items:[],limited:false} : null)
    const original=rawFields(event,detail,record,rules)
    const failureFields=request ? {raw:original?.raw??[],request} : original
    // Supplemental error context expires with the failure even if the matching
    // hit outlives it. A shared event UUID lets both detail views retrieve it.
    const id=hits.length || (record && category) ? randomUUID() : null
    const hit=detail && hits.length ? {...detail,items:detail.items.filter(item=>item.phrase)} : null
    metrics.pending++
    const saved=this.enqueue(async()=>{
      if (settings.revision!==this.get().revision) { metrics.dropped++; return false }
      const {daily,failures,activity,tokens}=this.db.tables
      await this.db.transaction(async client=>{
        // All increments share a statement and the optional detail shares their transaction.
        await client.query(`WITH saved AS (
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
        [...args,hits.length?id:digest(args),Number(ms!==null),ms||0,hits.length?new Date(at):null,
          Number(model),Number(event.scope==='web'),Number(event.scope==='tools'),
          Number(!!category),Number(hits.length>0),Number(!!usage),usage?.input??0,usage?.output??0,
          Number(event.scope!=='tools' && !!category),event.scope==='tools'?0:ms??0,Number(event.scope!=='tools' && ms!==null),
          hit && !category ? original : null,hit,...(model?[usage?.cacheRead??null,usage?.cacheWrite??null]:[])])
        if (!record || !category) return
        await client.query(`INSERT INTO ${failures} (${columns},id,occurred_at,elapsed_ms,body_bytes,truncated,mime,fields,raw_fields,hit_details)
          VALUES (${values},$16,$17,$18,$19,$20,$21,$22,$23::jsonb,$24::jsonb)`,
        [...args,id,new Date(at),ms,bytes,limited,event.mime||'','[]',failureFields,detail])
        await client.query(`DELETE FROM ${failures} WHERE scope=$1 AND owner_id=$2 AND id IN
          (SELECT id FROM ${failures} WHERE scope=$1 AND owner_id=$2 ORDER BY occurred_at DESC,id OFFSET $3)`,
        [this.db.scope,owner,limit])
      })
    })
    saved.then(()=>metrics.pending--,()=>{metrics.pending--;metrics.failed++})
    return saved
  }
  async cleanup(client) {
    const {tables,scope}=this.db
    const today=day(Date.now())
    // The numeric token calendar outlives account statistics and raw details.
    for (const [name,key,ttl] of [['daily','roll_days',defaults.roll],['activity','roll_days',defaults.roll],
      ['failures','keep_days',defaults.keep]]) {
      await client.query(`DELETE FROM ${tables[name]} t WHERE t.scope=$1
        AND t.day_no<=$3-COALESCE((SELECT s.${key} FROM ${tables.settings} s
          WHERE s.scope=$1 AND s.owner_id=$2),$4)`,[scope,globalOwner,today,ttl])
    }
  }
  async prune() {
    if (this.db) await this.db.transaction(async client=>{
      await this.cleanup(client)
      await client.query(`DELETE FROM ${this.db.tables.runtime} WHERE scope=$1 AND minute<=$2`,
        [this.db.scope,Math.floor(Date.now()/60000)-7*1440])
    })
  }
  async hitDetail({id,day:when,failure=false}) {
    const {scope,pool,tables:{daily,failures}}=this.db
    const missing={items:[],limited:false,missing:true}
    const {keep,roll}=this.get().value
    const age=day(Date.now())-when
    if (age<0 || age>=(failure?keep:roll)) return missing
    const sql=failure
      ? `SELECT hit_details,raw_fields FROM ${failures} WHERE scope=$1 AND day_no=$2 AND id=$3`
      : `SELECT COALESCE(f.hit_details,d.hit_details) AS hit_details,
            COALESCE(f.raw_fields-'request',d.raw_fields) AS raw_fields FROM ${daily} d
          LEFT JOIN ${failures} f ON $4 AND f.scope=d.scope AND f.owner_id=d.owner_id AND f.day_no=d.day_no AND f.id=$3::uuid
          WHERE d.scope=$1 AND d.day_no=$2 AND d.bucket=$3::uuid::text AND cardinality(d.matched_groups)>0`
    const {rows}=await pool.query(sql,failure?[scope,when,id]:[scope,when,id,age<keep])
    const row=rows[0]
    if (!row?.hit_details) return missing
    return row.raw_fields ? {...row.hit_details,raw:row.raw_fields.raw,
      ...(failure && row.raw_fields.request && {request:row.raw_fields.request})} : row.hit_details
  }
  async hits({days,flow='',group='',selectedDay=0,offset=0,pageSize=20,until}) {
    const db=this.db
    if (!db) return {rows:[],count:0}
    const {scope,pool,tables:{daily}}=db
    // Keep new events from shifting later pages. Retention still follows the current day.
    const now=Date.now()
    const cutoff=Math.min(now,until??now),end=day(cutoff)
    const start=Math.max(end-days,day(now)-this.get().value.roll)
    const matched=`FROM ${daily} WHERE scope=$1 AND day_no>$2 AND day_no<=$3 AND ($4=0 OR day_no=$4)
      AND cardinality(matched_groups)>0 AND ($5='' OR flow=$5)
      AND ($6='' OR $6::text COLLATE "C" = ANY(matched_groups))
      AND (occurred_at IS NULL OR occurred_at<=$7)`
    // Read the page and its total at one snapshot, including when the offset is past the last row.
    // Pre-v3 buckets have no timestamp; each represents its original count and mean duration.
    const result=await pool.query(`SELECT (SELECT count(*)::float8 ${matched}) AS count,
      COALESCE(json_agg(p ORDER BY p.day DESC,p.at DESC NULLS LAST,p.id),'[]') AS rows
      FROM (SELECT bucket AS id,day_no AS day,event_count::float8 AS count,
        (extract(epoch FROM occurred_at)*1000)::float8 AS at,
        elapsed_ms::float8/NULLIF(timed_count,0) AS ms,
        flow,source_name AS name,category,matched_groups AS groups,matched_positions AS positions
        ${matched}
        ORDER BY day_no DESC,occurred_at DESC NULLS LAST,bucket LIMIT $8 OFFSET $9) p`,
    [scope,start,end,selectedDay,flow,group,new Date(cutoff),pageSize,offset])
    return {...result.rows[0],until:cutoff}
  }
  async read({days,flow='',kind='',group='',offset=0,pageSize=20,category='',search='',selectedDay=0,view='all'}) {
    const today=day(Date.now()), cfg=this.get().value
    const db=this.db
    const result={today,totals:[],users:[],failures:[],count:0,sessions:0}
    if (!db) return result
    const {scope,pool,tables:{daily,failures}}=db
    const where=`scope=$1 AND day_no>$2 AND day_no<=$3 AND ($4='' OR flow=$4)
      AND ($5='' OR $5=ANY(content_kinds))
      AND ($6='' OR $6::text COLLATE "C" = ANY(matched_groups))`
    const filters=retention=>[scope,today-Math.min(days,retention),today,flow,kind,group]
    if (view!=='failures') {
      // One snapshot for all counters. Never return raw owner ids or session hashes.
      const {rows:[summary]}=await pool.query(`WITH filtered AS (
          SELECT ${fields},owner_id,session_hash,event_count,elapsed_ms,timed_count
          FROM ${daily} WHERE ${where}
        ), totals AS (
          SELECT day,flow,name,category,status,code,page,size,kinds,sources,groups,positions,
            sum(event_count)::float8 AS count,sum(elapsed_ms)::float8 AS elapsed,sum(timed_count)::float8 AS timed
          FROM filtered GROUP BY 1,2,3,4,5,6,7,8,9,10,11,12
        ), users AS (
          SELECT g.name,count(DISTINCT owner_id)::int AS active
          FROM filtered CROSS JOIN LATERAL unnest(groups) AS g(name) GROUP BY g.name
        )
        SELECT count(DISTINCT (owner_id,session_hash)) FILTER (WHERE session_hash<>'')::int AS sessions,
          coalesce((SELECT json_agg(t) FROM totals t),'[]') AS totals,
          coalesce((SELECT json_agg(u) FROM users u),'[]') AS users FROM filtered`,filters(cfg.roll))
      Object.assign(result,summary)
    }
    if (view!=='charts') {
      // Filter and paginate on the server across the full retention window.
      const matched=`FROM ${failures} WHERE ${where} AND ($7='' OR category=$7) AND ($8=0 OR day_no=$8)
        AND ($9='' OR strpos(lower(concat_ws(' ',source_name,error_code,page_kind,http_status,
          array_to_string(matched_groups,' '),array_to_string(content_sources,' '))),lower($9))>0)`
      const {rows:[details]}=await pool.query(`SELECT (SELECT count(*)::float8 ${matched}) AS count,
          coalesce(json_agg(p ORDER BY p.at DESC,p.id),'[]') AS failures
        FROM (SELECT ${fields},id,elapsed_ms::float8 AS ms,body_bytes::float8 AS bytes,
            truncated AS limited,mime,(extract(epoch FROM occurred_at)*1000)::float8 AS at
          ${matched} ORDER BY occurred_at DESC,id LIMIT $10 OFFSET $11) p`,
      [...filters(cfg.keep),category,selectedDay,search,pageSize,offset])
      Object.assign(result,details)
    }
    return result
  }
  async close() { this.closed=true; await this.pending; await this.routes.close() }
}

export { Store }
