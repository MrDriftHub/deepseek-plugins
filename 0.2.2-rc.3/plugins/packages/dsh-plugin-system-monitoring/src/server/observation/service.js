// Process-local counters. Never retain a request, account or individual latency.
export function serviceMetrics(store, now = () => performance.now()) {
  let source, counters
  function current(db) {
    // A replacement monitoring database starts its own interval. A stream
    // already in progress will close against its original counters.
    if (!counters || source !== db) {
      source = db
      counters = {inflight:0,peak:0,elapsed:0,count:0}
    }
    return counters
  }

  store.beginModel = () => {
    const db = store.db
    if (!db) return
    const stats = current(db)
    const start = now()
    stats.inflight++
    stats.peak = Math.max(stats.peak,stats.inflight)
    return completed => {
      stats.inflight--
      if (!completed) return
      stats.elapsed += now()-start
      stats.count++
    }
  }

  return () => {
    const db = store.db
    const pool = db?.poolStats()
    const stats = current(db)
    const sample = {
      inflight:stats.inflight, peak:stats.peak,
      latency:stats.count ? stats.elapsed/stats.count : null,
      poolTotal:pool?.totalCount ?? null, poolIdle:pool?.idleCount ?? null,
      poolWaiting:pool?.waitingCount ?? null,
    }
    stats.peak = stats.inflight
    stats.elapsed = stats.count = 0
    return sample
  }
}
