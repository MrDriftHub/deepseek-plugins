import { loadSettings } from './settings.js'
export async function recordRuntime(db, {markDay,minute,today,m,pending,dropped,failed,svc}) {
  const coverage=markDay ? `WITH observed AS (
    INSERT INTO ${db.tables.token_days} (scope,day_no) VALUES ($1,$22)
    ON CONFLICT(scope,day_no) DO NOTHING
  ) ` : ''
  await db.transaction(client=>client.query(`${coverage}INSERT INTO ${db.tables.runtime}
    (scope,minute,process_cpu,process_rss,container_cpu,cpu_limit,container_memory,memory_limit,
      disk_available,disk_total,pending,dropped,failed,net_rx,net_tx,
      inflight,peak,latency,pool_total,pool_idle,pool_waiting)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
    ON CONFLICT(scope,minute) DO NOTHING`,
  [db.scope,minute,m.processCpu,m.processRss,m.containerCpu,m.cpuLimit,m.containerMemory,m.memoryLimit,
    m.diskAvailable,m.diskTotal,pending,dropped,failed,m.netRx,m.netTx,
    svc.inflight,svc.peak,svc.latency,svc.poolTotal,svc.poolIdle,svc.poolWaiting,...(markDay?[today]:[])]))
}

export async function readPlatform(db, {today,minute,days,hours,step,globalOwner,roll}) {
  const {activity,runtime}=db.tables
  const retention = (await loadSettings(db, globalOwner))?.roll ?? roll
  const {rows:[row]}=await db.pool.query(`
    WITH periods AS (
      SELECT a.day_no AS day,count(DISTINCT a.owner_id) FILTER (WHERE a.model+a.web+a.tools>0)::int AS active,
        sum(a.model) AS model,sum(a.web) AS web,sum(a.tools) AS tools,sum(a.errors) AS errors,
        sum(a.request_errors) AS "requestErrors",sum(a.request_ms) AS "requestMs",sum(a.request_timed) AS "requestTimed",
        sum(a.hits) AS hits,sum(a.reported) AS reported,sum(a.input_tokens) AS input,sum(a.output_tokens) AS output
      FROM ${activity} a
      WHERE a.scope=$1 AND a.day_no>$2::int-$3::int AND a.day_no<=$2
        AND a.day_no>$2-$4::int
      GROUP BY GROUPING SETS ((a.day_no),())
    ), history AS (
      SELECT ($5::bigint-minute)/$6 AS slot,avg(container_cpu) AS "containerCpu",avg(process_cpu) AS "processCpu",
        avg(container_memory) AS "containerMemory",avg(process_rss) AS "processRss",
        avg(disk_available) FILTER (WHERE inflight IS NOT NULL) AS "diskAvailable",avg(pending) AS pending,
        avg(net_rx) AS "netRx",avg(net_tx) AS "netTx",avg(inflight) AS inflight,max(peak) AS peak,
        avg(latency) AS latency,avg(pool_total) AS "poolTotal",avg(pool_idle) AS "poolIdle",avg(pool_waiting) AS "poolWaiting"
      FROM ${runtime} WHERE scope=$1 AND minute>$5-$7 AND minute<=$5 GROUP BY 1
    ), latest AS (
      SELECT minute,container_cpu AS "containerCpu",cpu_limit AS "cpuLimit",process_cpu AS "processCpu",
        container_memory AS "containerMemory",memory_limit AS "memoryLimit",process_rss AS "processRss",
        CASE WHEN inflight IS NOT NULL THEN disk_available END AS "diskAvailable",
        CASE WHEN inflight IS NOT NULL THEN disk_total END AS "diskTotal",pending,dropped,failed,
        net_rx AS "netRx",net_tx AS "netTx",inflight,peak,latency,
        pool_total AS "poolTotal",pool_idle AS "poolIdle",pool_waiting AS "poolWaiting"
      FROM ${runtime} WHERE scope=$1 AND minute<=$5 ORDER BY minute DESC LIMIT 1
    )
    SELECT (SELECT active FROM periods WHERE day IS NULL) AS active,
      coalesce((SELECT json_agg(p ORDER BY day) FROM periods p WHERE day IS NOT NULL),'[]') AS daily,
      coalesce((SELECT json_agg(h ORDER BY slot DESC) FROM history h),'[]') AS history,
      (SELECT row_to_json(l) FROM latest l) AS latest`,
  [db.scope,today,days,retention,minute,step,hours*60])
  return row
}

export async function readTokens(db, {monthly,from,to}) {
  const {tokens,token_days:coverage}=db.tables
  const bucket=monthly?"date_trunc('month',(date '1970-01-01'+day_no)::timestamp)::date - date '1970-01-01'":'day_no'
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
  return row
}
