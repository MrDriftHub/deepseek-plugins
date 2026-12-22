import { filterReferences, reference, resolveNames } from '../documents.js'
import { ensure, matches, paginate } from '../protocol.js'

const modes = { text: '全文检索', vector: '向量检索', hybrid: '混合检索' }

// Keep only IDs in storage. Re-resolve names and redact revoked libraries
// even for a scope that was valid when a historical task began.
function scopeView(run, libraries) {
  const { kind, libraryIds } = run.scope ?? { kind: 'selected', libraryIds: [run.libraryId] }
  const visible = []
  for (const id of libraryIds) {
    const library = libraries.get(id)
    if (library) visible.push({ id, name: library.name })
  }
  return { kind, libraries: visible, unavailable: libraryIds.length - visible.length }
}

export function summary(run, libraries) {
  const { id, started, mode, limit, rerank, total, status, rows } = run
  let hits = 0, errors = 0, duration = 0, degraded = 0
  for (const row of rows) {
    if (row.error) { errors++; continue }
    hits += Number(row.rank > 0)
    degraded += Number(row.degraded.length > 0)
    duration += row.ms
  }
  const done = run.tally?.done ?? rows.length
  if (run.tally) ({ hits, errors, duration, degraded } = run.tally)
  const evaluated = done - errors
  return { id, started, mode, limit, rerank, total, status, done, evaluated, hits, errors, degraded,
    strategy: run.strategy ?? 'full', eligible: run.eligible ?? total, requested: run.requested,
    sourceRunId: run.sourceRunId, scope: scopeView(run, libraries),
    average: evaluated ? Math.round(duration / evaluated) : null,
    rate: evaluated ? hits / evaluated : null }
}

// Read each library separately and restore the original global rank.
async function passages({ rag, peer, signal, libraries, runId }, hits) {
  const result = Array(hits.length).fill(null)
  for (const [libraryId, group] of Map.groupBy(hits.entries(), ([, hit]) => hit.libraryId)) {
    const library = libraries.get(libraryId)
    if (!library) continue
    const references = group.map(([, { documentId, chunkId }]) => ({ documentId, chunkId }))
    const chunks = await rag.readChunks(peer, { libraryId, references, signal, purpose: 'report', runId })
    group.forEach(([rank], i) => {
      if (chunks[i]) result[rank] = { ...chunks[i], libraryId, library: library.name }
    })
  }
  return result
}

// Old reports used the task library for both sides. Never infer a library
// from a filename or render a revoked reference, even when filtering by text.
function reportRows(run, libraries) {
  if (!run) return []
  const ids = new Set(run.scope?.libraryIds ?? [run.libraryId])
  return run.rows.map(row => {
    const libraryId = row.libraryId ?? run.libraryId
    if (!libraries.has(libraryId)) return {
      ...row, libraryId: null, documentId: null, query: '', expected: '', hits: [], restricted: true,
    }
    return { ...row, libraryId, outside: !ids.has(libraryId) }
  })
}

function outcome(row, docs, libraries) {
  return { ...reference(row, docs, libraries), rank: row.rank, ms: row.ms, degraded: row.degraded,
    error: row.error, outside: row.outside, restricted: row.restricted }
}

export async function queryReport(scope, input, runs, domain) {
  const { libraries } = scope
  const { action, keyword, index } = input
  if (action === 'tasks') {
    const tasks = (await runs.list(scope)).map(run => summary(run, libraries)).filter(run => matches([
      modes[run.mode], run.rerank ? '重排' : '', 'Top ' + run.limit, ...run.scope.libraries.map(l => l.name), run.mode,
      run.scope.kind === 'enabled' ? '全部已启用库' : '',
      new Date(run.started).toLocaleString('zh-CN'),
    ].join(' '), keyword))
    return paginate(tasks, input)
  }
  const history = action === 'detail' ? [] : await runs.list(scope)
  const selectedId = input.runId ?? history[0]?.id
  const run = selectedId && await runs.get(scope, selectedId)
  let page, known
  if (run && domain.page) {
    page = await domain.page(scope, input, run, resolveNames)
    page.items = reportRows({ ...run, rows: page.items }, libraries)
  } else {
    const local = await filterReferences(scope, reportRows(run, libraries), input)
    known = local.docs
    const { filtered } = local
    page = action === 'detail' ? { items: filtered.slice(index,index + 1), total: filtered.length } : paginate(filtered, input)
  }
  const docs = known ?? await resolveNames(scope, page.items)
  if (action === 'detail') {
    const [row] = page.items
    ensure(row, 404, 'gone')
    const hits = await passages({ ...scope, runId: run.id }, row.hits.map(hit => ({ ...hit, libraryId: hit.libraryId ?? run.libraryId })))
    return { task: summary(run, libraries), total: page.total, index, row: outcome(row, docs, libraries), hits }
  }
  return { ...page, history: history.map(task => ({
    id: task.id, started: task.started, mode: task.mode, limit: task.limit,
    strategy: task.strategy ?? 'full', total: task.total, scope: scopeView(task, libraries),
  })), task: run ? summary(run, libraries) : null, items: page.items.map(row => outcome(row, docs, libraries)) }
}
