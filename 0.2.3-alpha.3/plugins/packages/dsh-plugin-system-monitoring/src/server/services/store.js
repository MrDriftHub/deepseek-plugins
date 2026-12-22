import { z } from 'zod'
import { createHash, randomUUID } from 'node:crypto'
import { day, lines, positions, scopes, sizeLabel } from '../../inspect.js'
import { details, rawFields } from '../observation/details.js'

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

function retention() {
  return {globalOwner, today:day(Date.now()), defaults:{keep:defaults.keep,roll:defaults.roll}}
}

class Store {
  constructor(connections,warn) {
    this.routes=connections
    this.warn=warn
    this.settings=initial
    this.pending=Promise.resolve()
    this.auditPending=Promise.resolve()
    this.metrics={pending:0,dropped:0,failed:0}
    this.closed=false
  }
  get db() { return this.routes.db }
  get() { return this.settings }
  async restore() {
    if (!this.db) return
    const {revision,...value}=await this.db.loadSettings(globalOwner) ?? {}
    this.settings=revision ? {revision,value:config.parse(value)} : initial
    await this.prune()
  }
  enqueue(task) {
    if (this.closed) return Promise.resolve()
    const result=this.pending.then(task)
    this.pending=result.catch(()=>this.warn('监控中心操作未完成'))
    return result
  }
  enqueueAudit(task) {
    if (this.closed) return Promise.resolve()
    const result=this.auditPending.then(task)
    this.auditPending=result.catch(()=>{})
    return result
  }
  save(revision,value,format,authorized=()=>true) {
    const owner=globalOwner
    return this.enqueue(async()=>{
      const current=this.get()
      if (!authorized() || !this.db || current.revision!==revision) return null
      if (format!==2 && current.value.rules.some(g=>g.replacements?.length)) return null
      const next={revision:randomUUID(),value}
      const trim=value.keep<current.value.keep || value.roll<current.value.roll
      await this.db.saveSettings({owner,revision,next,retention:trim ? retention() : undefined},authorized)
      this.settings=next
      return next
    })
  }
  record(owner,settings,event) {
    if (this.closed || !this.db || settings.value[event.scope]===false) return
    // Bound queued observations only. Settings, cleanup and shutdown still run under load.
    const metrics=this.metrics
    if (metrics.pending>=2048) {
      if (!metrics.dropped++) this.warn('监控写入队列已满，部分事件未记录')
      return false
    }
    const {rules,record}=settings.value
    const {hits,matches,kinds,sources,limited}=event.scan
    const {at,ms=null,bytes=null,category=''}=event
    const {eventId,origin,severity,recovery,causeId,requestId,traceId,spanId,parentSpanId,
      runId,endReason,message,attempt,operationId}=event
    const dimensions={
      eventId,origin,severity,recovery,causeId,requestId,traceId,spanId,parentSpanId,
      runId,endReason,message,attempt,operationId,
      owner, day:day(at), sessionHash:event.session?digest([owner,event.session]).slice(0,16):'',
      scope:event.scope, flow:scopes[['model','web','tools'].indexOf(event.scope)] ?? event.flow,
      name:event.name, status:event.status||0, code:event.code||'', page:event.page||'',
      size:sizeLabel(bytes), kinds, sources, groups:hits.map(i=>rules[i].name), positions:matches.map(i=>positions[i]),
    }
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
      await this.db.record({...dimensions, at, category, ms, bytes, limited, record, usage,
        id, hit, detail, original, failureFields, limit, mime:event.mime||''})
    })
    saved.then(()=>metrics.pending--,()=>{metrics.pending--;metrics.failed++})
    return saved
  }
  async prune() {
    await this.db?.prune(retention(), Math.floor(Date.now()/60000)-7*1440)
  }
  async hitDetail({id,day:when,failure=false}) {
    const missing={items:[],limited:false,missing:true}
    const {keep,roll}=this.get().value
    const age=day(Date.now())-when
    if (age<0 || age>=(failure?keep:roll)) return missing
    const row=await this.db.hitDetail({id,when,failure,includeFailure:age<keep})
    if (!row?.hit_details) return missing
    return row.raw_fields ? {...row.hit_details,raw:row.raw_fields.raw,
      ...(failure && row.raw_fields.request && {request:row.raw_fields.request})} : row.hit_details
  }
  async hits({days,flow='',group='',selectedDay=0,offset=0,pageSize=50,until}) {
    const db=this.db
    if (!db) return {rows:[],count:0}
    // Keep new events from shifting later pages. Retention still follows the current day.
    const now=Date.now()
    const cutoff=Math.min(now,until??now),end=day(cutoff)
    const start=Math.max(end-days,day(now)-this.get().value.roll)
    return db.hits({start,end,cutoff,selectedDay,flow,group,pageSize,offset})
  }
  async read({days,flow='',kind='',group='',offset=0,pageSize=50,category='',origin='',severity='',recovery='',search='',selectedDay=0,view='all'}) {
    const today=day(Date.now()), cfg=this.get().value
    const db=this.db
    if (!db) return {today,totals:[],users:[],failures:[],count:0,sessions:0}
    return db.read({today,keep:cfg.keep,roll:cfg.roll,days,flow,kind,group,offset,pageSize,category,origin,severity,recovery,search,selectedDay,view})
  }
  async close() { this.closed=true; await Promise.all([this.pending,this.auditPending]); await this.routes.close() }
}

export { Store }
