import {day} from '../../inspect.js'
import {defaults,globalOwner} from '../services/store.js'
import {createSampler} from '../observation/runtime.js'
import {serviceMetrics} from '../observation/service.js'

export function canMonitor(identity) {
  const capabilities=identity?.authorization?.capabilities
  return !!identity?.user?.id && !!identity?.session?.id &&
    identity.authorization?.enabled === true && identity.authorization.approval === 'approved' &&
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
        await db.recordRuntime({markDay,minute,today,m,pending,dropped,failed,svc})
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
  const row=await db.readPlatform({today,minute,days,hours,step,globalOwner,roll:defaults.roll})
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
