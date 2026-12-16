import { day } from '../inspect.js'

// Day numbers already include the Beijing offset. UTC arithmetic on those numbers
// keeps month boundaries independent of the host and PostgreSQL time zones.
const start = (year, month) => Date.UTC(year,month-1,1)/86400000
export const validPeriod = ({year,month=1}) => start(year,month)<=day(Date.now())

export function tokenWindow(period,today) {
  if (typeof period==='number') return {from:today-period+1,to:today}
  const {year,month}=period
  const first=month??1
  const end=m=>Math.min(start(year,m+1),today+1)
  const from=start(year,first),to=end(month??12)-1
  const months=month ? undefined : Array.from({length:12},(_,i)=>{
    const day=start(year,i+1)
    return {day,days:Math.max(0,end(i+1)-day)}
  })
  return {from,to,months}
}

// Both the global totals and the per-model series come from one snapshot.
// token_days holds only the pre-model balance and anonymous coverage markers.
// Reading an entire year still returns at most twelve rows per model.
export async function readTokens(db,period) {
  const today=day(Date.now())
  const {from,to,months}=tokenWindow(period,today)
  const {tokens,token_days:coverage}=db.tables
  const bucket=months?"date_trunc('month',(date '1970-01-01'+day_no)::timestamp)::date - date '1970-01-01'":'day_no'
  const {rows:[row]}=await db.pool.query(`
    WITH usage_rows AS (
      SELECT day_no,model_name,request_count AS requests,reported_count AS reported,
        input_tokens AS input,output_tokens AS output,cache_reported_count AS cached,
        cache_read_tokens AS hits,cache_miss_tokens AS misses,cache_write_tokens AS writes,
        cache_write_reported_count AS write_reports
      FROM ${tokens} WHERE scope=$1 AND day_no BETWEEN $2 AND $3
      UNION ALL
      SELECT day_no,NULL,requests,reported,input_tokens,output_tokens,0,0,0,0,0
      FROM ${coverage} WHERE scope=$1 AND day_no BETWEEN $2 AND $3
    ), totals AS (
      SELECT ${bucket} AS day,count(DISTINCT day_no) AS observed,sum(requests) AS requests,
        sum(reported) AS reported,sum(input) AS input,sum(output) AS output
      FROM usage_rows GROUP BY 1
    ), models AS (
      SELECT ${bucket} AS day,model_name AS model,sum(requests) AS requests,
        sum(reported) AS reported,sum(input) AS input,sum(output) AS output,
        sum(cached) AS "cacheReported",sum(hits) AS "read",sum(misses) AS miss,
        sum(writes) AS "write",sum(write_reports) AS "writeReported"
      FROM usage_rows WHERE model_name IS NOT NULL GROUP BY 1,2
    )
    SELECT least((SELECT min(day_no) FROM ${tokens} WHERE scope=$1),
                 (SELECT min(day_no) FROM ${coverage} WHERE scope=$1)) AS first,
      (SELECT json_agg(t) FROM totals t) AS history,
      (SELECT json_agg(m ORDER BY day,model) FROM models m) AS daily`,
    [db.scope,from,to])
  const totals=new Map((row.history??[]).map(entry=>[entry.day,entry]))
  const buckets=months??Array.from({length:to-from+1},(_,i)=>({day:from+i,days:1}))
  const history=buckets.map(({day,days})=>{
    const {observed=0,requests=0,reported=0,input=0,output=0}=totals.get(day)??{}
    // An idle monitored day and a gap both have zero requests, even in recent windows.
    return {day,requests,reported,input,output,days,observed}
  })
  return {today,firstDay:row.first??today,history,daily:row.daily??[]}
}
