import {day} from '../inspect.js'
import {defaults,globalOwner} from './store.js'
import {createSampler} from './runtime.js'
import {serviceMetrics} from './service.js'

export function canMonitor(identity) {
  const capabilities=identity?.authorization?.capabilities
  return !!identity?.user?.id && !!identity?.session?.id &&
    Array.isArray(capabilities) && capabilities.includes('system.self.access')
}

export function runtimeMonitor(store) {
  const sample=createSampler()
  const sampleService=serviceMetrics(store)
  let running=false, stopped=false, coveredScope, coveredDay
  async function capture() {
    const db=store.db
    if (!db || running || stopped) return
    running=true
    try {
      const now=Date.now(), minute=Math.floor(now/60000), today=day(now)
      const markDay=store.get().value.model && (coveredScope!==db.scope || coveredDay!==today)
      const {pending,dropped,failed}=store.metrics
      const svc=sampleService()
      const m=await sample()
      if (stopped || db!==store.db) return
      await store.enqueue(async()=>{
        if (db!==store.db) return
        // Mark idle days only while collecting models. Cache a successful commit
        // so the other samples that day take the normal runtime-only path.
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
        if (markDay) {
          coveredScope=db.scope
          coveredDay=today
        }
      })
    } catch { /* The writer reports failures. Sampling must never disrupt the host. */ }
    finally { running=false }
  }
  return {capture,start(){
    void capture()
    const timer=setInterval(capture,60000)
    timer.unref()
    return ()=>{stopped=true;clearInterval(timer)}
  }}
}

// One snapshot. No raw events, user identifiers, session hashes or group names leave PostgreSQL.
// Pre-network samples have no inflight value and used an unreliable disk block size on shared mounts.
export async function readPlatform(db,days,hours=1) {
  const now=Date.now(),today=day(now),minute=Math.floor(now/60000)
  const step=hours===1?1:hours===24?15:120
  const {activity,runtime,settings}=db.tables
  const {rows:[row]}=await db.pool.query(`
    WITH periods AS (
      SELECT a.day_no AS day,count(DISTINCT a.owner_id)::int AS active,
        sum(a.model) AS model,sum(a.web) AS web,sum(a.tools) AS tools,sum(a.errors) AS errors,
        sum(a.request_errors) AS "requestErrors",sum(a.request_ms) AS "requestMs",sum(a.request_timed) AS "requestTimed",
        sum(a.hits) AS hits,sum(a.reported) AS reported,sum(a.input_tokens) AS input,sum(a.output_tokens) AS output
      FROM ${activity} a
      WHERE a.scope=$1 AND a.day_no>$2::int-$3::int AND a.day_no<=$2
        AND a.day_no>$2-coalesce((SELECT roll_days FROM ${settings} WHERE scope=$1 AND owner_id=$8),$4)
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
  [db.scope,today,days,defaults.roll,minute,step,hours*60,globalOwner])
  return {...row,today,minute,step}
}

// Share in-flight reads for each database and retention policy across signed-in users.
export function platformReader(store,read=readPlatform) {
  const cache=new Map()
  return (days,hours)=>{
    const db=store.db, now=Date.now(), key=JSON.stringify([days,hours])
    const current=cache.get(key),revision=store.get().revision
    if (current?.db===db && current?.day===day(now) && current.revision===revision && current.until>now) return current.result
    const entry={db,day:day(now),revision,until:Infinity}
    entry.result=read(db,days,hours).then(result=>{
      entry.until=Date.now()+15000
      return result
    },error=>{
      if (cache.get(key)===entry) cache.delete(key)
      throw error
    })
    cache.set(key,entry)
    // The calendar adds historical years and months to the fixed set of presets.
    if (cache.size>32) cache.delete(cache.keys().next().value)
    return entry.result
  }
}
