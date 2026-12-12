// Calendar days in Asia/Shanghai, independent of server and viewer time zones.
const day = 86400000
const offset = 8 * 3600000
const date = ms => new Date(ms + offset).toISOString().slice(0, 10)
export function windowFor(days, now = Date.now()) {
  const end = Math.floor((now + offset) / day) * day + day - offset
  const start = end - days * day
  return { start, end, dates: Array.from({ length: days }, (_, i) => date(start + i * day)) }
}

function bucket(limit = 0) {
  return { evaluated: 0, errors: 0, skipped: 0, hits: 0, duration: 0, ranks: Array(limit).fill(0),
    inScope: 0, returned: 0, documentHits: 0 }
}

// Cumulative stages. Each question advances at most once per stage, even with duplicate hits.
export function groups(run) {
  const ids = new Set(run.scope?.libraryIds ?? [run.libraryId])
  const map = new Map()
  for (const row of run.rows) {
    const id = row.libraryId ?? run.libraryId
    if (!map.has(id)) map.set(id, bucket(run.limit))
    const b = map.get(id)
    if (row.skipped) b.skipped++
    else if (row.error) b.errors++
    else {
      b.evaluated++
      b.duration += row.ms
      if (!row.rank && !ids.has(id)) continue
      b.inScope++
      if (!row.rank && !(row.any_hit ?? row.hits.length)) continue
      b.returned++
      const found = row.found ?? row.hits.some(hit =>
        (hit.libraryId ?? run.libraryId) === id && hit.documentId === row.documentId)
      if (!row.rank && !found) continue
      b.documentHits++
      if (row.rank) {
        b.hits++
        b.ranks[row.rank - 1]++
      }
    }
  }
  return [...map].map(([libraryId, b]) => ({
    ...b, libraryId, runId: run.id, mode: run.mode, limit: run.limit, started: run.started,
  }))
}

function add(to, from) {
  for (const key of Object.keys(to)) if (key !== 'ranks') to[key] += from[key]
  from.ranks.forEach((n, i) => { to.ranks[i] = (to.ranks[i] || 0) + n })
}
const modes = () => ({ hybrid: bucket(), vector: bucket(), text: bucket() })
export function aggregate(scope, dates, rows, frequent, limits, hasHistory) {
  const ids = new Set()
  const totals = bucket()
  const comparison = modes()
  const days = Object.fromEntries(dates.map(d => [d, { date: d, totals: bucket(), modes: modes() }]))
  const libraries = new Map()
  for (const [id, library] of scope.libraries) {
    if (!scope.libraryId || scope.libraryId === id)
      libraries.set(id, { id, name: library.name, totals: bucket(), days: {} })
  }
  for (const row of rows) {
    const { libraryId, mode, runId, started } = row
    const d = date(started)
    const lib = libraries.get(libraryId)
    if (!days[d] || !lib) continue
    ids.add(runId)
    for (const target of [totals, comparison[mode], days[d].totals, days[d].modes[mode], lib.totals, lib.days[d] ??= bucket()])
      add(target, row)
  }
  return { hasHistory, limits, tasks: ids.size, totals, modes: comparison, days: Object.values(days),
    libraries: [...libraries.values()], frequent }
}

// The built-in file domain has no SQL engine. Keep its scoring semantics identical.
export function fileDashboard(scope, input, runs, range) {
  const rows = [], limits = new Set(), matches = new Map()
  let hasHistory = false
  for (const run of runs) {
    if (run.targeted || !['completed', 'partial'].includes(run.status)) continue
    const visible = run.rows.filter(row => scope.libraries.has(row.libraryId ?? run.libraryId))
    if (!visible.length) continue
    hasHistory = true
    limits.add(run.limit)
    if (run.started < range.start || run.started >= range.end || (input.limit && input.limit !== run.limit)) continue
    const selected = visible.filter(r => !scope.libraryId || scope.libraryId === (r.libraryId ?? run.libraryId))
    rows.push(...groups({ ...run, rows: selected }))
    for (const r of selected) {
      if (r.error || r.skipped || !r.rank || !r.questionId || !r.questionRevision) continue
      const key = r.questionId + '/' + r.questionRevision
      if (!matches.has(key)) matches.set(key, { query: r.query, libraryId: r.libraryId ?? run.libraryId, count: 0 })
      matches.get(key).count++
    }
  }
  const frequent = [...matches.values()].sort((a, b) => b.count - a.count).slice(0, 5)
  return aggregate(scope, range.dates, rows, frequent, [...limits], hasHistory)
}
