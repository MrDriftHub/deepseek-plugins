import { createHash, randomUUID } from 'node:crypto'
import { documentKey, ensure, matches, paginate } from './protocol.js'

const hash = (seed, value) => createHash('md5').update(seed + value).digest('hex')
const pick = ({ id, revision, query, expected, libraryId, documentId }) => ({ id, revision, query, expected, libraryId, documentId })
const sameIds = (a, b) => a?.length === b.length && new Set(a).size === b.length && a.every(id => b.includes(id))

// One seeded permutation per file, then interleave files within each library
// and libraries across the pool. Short groups drop out when exhausted.
function sampled(rows, strategy, seed, size) {
  const ordered = rows.map(row => ({ row, key: hash(seed, row.id) })).sort((a,b) => a.key.localeCompare(b.key))
  if (strategy === 'stratified') {
    const round = key => {
      const counts = new Map()
      for (const item of ordered) {
        const id = key(item.row)
        item.turn = counts.get(id) ?? 0
        counts.set(id, item.turn + 1)
      }
      ordered.sort((a,b) => a.turn - b.turn)
    }
    round(documentKey)
    round(q => q.libraryId)
  }
  return ordered.slice(0, size).map(item => item.row)
}

async function subset(app, scope, ids) {
  const set = new Set(ids)
  return (await app.dataset(scope)).filter(q => set.has(q.libraryId))
}

export async function resolve(scope, ids) {
  const resolved = await scope.rag.resolveScope(scope.peer, {
    libraryIds: ids, libraryId: scope.libraryId, signal: scope.signal,
  })
  ensure(resolved.libraryIds.length, 409, 'noEnabled')
  ensure(resolved.libraryIds.every(id => scope.libraries.has(id)), 409, 'scopeChanged')
  if (ids) ensure(sameIds(resolved.libraryIds, ids), 403, 'denied')
  return resolved
}

export async function candidates(app, scope, input, names) {
  const { libraryIds } = await resolve(scope, input.libraryIds)
  const store = app.questions
  const library = id => scope.libraries.get(id).name
  if (input.strategy === 'specific') {
    const page = store.options ? await store.options(scope.owner, libraryIds, input)
      : paginate((await subset(app, scope, libraryIds)).filter(q => matches(q.query, input.keyword)), input)
    const docs = await names(scope, page.items)
    return { ...page, items: page.items.map(q => ({ id: q.id, name: q.query, library: library(q.libraryId),
      document: docs.get(documentKey(q)) })) }
  }
  const rows = store.documents ? await store.documents(scope.owner, libraryIds)
    : [...Map.groupBy(await subset(app, scope, libraryIds), documentKey).values()].map(group => ({
      libraryId: group[0].libraryId, documentId: group[0].documentId, count: group.length,
    }))
  const docs = await names(scope, rows)
  const options = rows.map(q => ({ id: q.documentId, name: docs.get(documentKey(q)),
    library: library(q.libraryId), count: q.count }))
    .filter(q => q.name && matches(q.name, input.keyword))
    .sort((a,b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
  return paginate(options, input)
}

// Public chunk handles contain the published generation, even when the
// expected document did not occur among the Top K hits. Never read its body.
export async function generation(scope, row) {
  const { libraryId, documentId } = row
  try {
    const out = await scope.rag.listDocumentChunks(scope.peer, { libraryId, documentId, signal: scope.signal })
    return out.chunkIds[0]?.split('/')[0]
  } catch (error) {
    if (error.status === 404 || error.status === 409) return undefined
    throw error
  }
}

async function incremental(app, scope, ids, input, revision) {
  let rows
  if (app.questions.previous) {
    rows = await app.questions.previous(scope.owner, ids, input, revision)
  } else {
    const previous = new Map()
    for (const task of await app.runs.list(scope)) {
      if (task.mode !== input.mode || task.limit !== input.limit || task.configRevision !== revision ||
          !sameIds(task.scope?.libraryIds, ids)) continue
      for (const row of task.rows) {
        if (row.error || !row.questionRevision || !row.sourceGeneration) continue
        const history = previous.get(row.questionRevision) ?? new Set()
        history.add(row.sourceGeneration)
        previous.set(row.questionRevision, history)
      }
    }
    rows = (await subset(app, scope, ids)).map(q => ({ ...q, previous: [...(previous.get(q.revision) ?? [])] }))
  }
  const changed = []
  for (const group of Map.groupBy(rows, documentKey).values()) {
    scope.signal.throwIfAborted()
    const current = group.some(q => q.previous?.length) && await generation(scope, group[0])
    for (const q of group) if (!current || !q.previous?.includes(current)) changed.push(q.id)
  }
  return changed
}

function priorRows(source, method) {
  const all = source.snapshots ?? source.rows.map(q => ({ ...q, id: q.questionId, revision: q.questionRevision,
    libraryId: q.libraryId ?? source.libraryId }))
  if (method === 'resume') return all.slice(source.rows.length)
  if (method === 'missed' || method === 'retry') return all.filter((q,i) => {
    const row = source.rows[i]
    return row && (method === 'retry' ? row.error : !row.error && !row.rank)
  })
  return all
}

export async function plan(app, scope, input, cfg) {
  let { strategy, sampleSize, libraryIds, sourceRunId, questionIds, documentIds } = input
  const preview = input.action === 'estimate'
  const store = app.questions
  let source, selected
  if (sourceRunId) {
    source = app.domain.source ? await app.domain.source(scope.owner, sourceRunId)
      : await app.runs.get(scope, sourceRunId)
    ensure(source && source.status !== 'running', 409, 'gone')
    libraryIds = source.scope?.libraryIds ?? [source.libraryId]
    if (strategy === 'resample') {
      ensure(['stratified','random'].includes(source.strategy), 400, 'invalid')
      strategy = source.strategy
      sampleSize = source.requested
    } else {
      selected = app.domain.replay ? await app.domain.replay(scope.owner, sourceRunId, strategy)
        : priorRows(source, strategy)
      ensure(selected.every(q => scope.libraries.has(q.libraryId)), 403, 'denied')
    }
  }
  const resolved = await resolve(scope, libraryIds)
  const ids = resolved.libraryIds
  const seed = sampleSize ? randomUUID() : undefined
  let eligible
  if (selected) eligible = selected.length
  else if (!strategy) {
    // Existing API calls deliberately compare one personal dataset across scopes.
    selected = await app.dataset(scope)
    eligible = selected.length
  } else {
    if (strategy === 'incremental') {
      questionIds = await incremental(app, scope, ids, input, cfg.revision)
      if (preview) return { total: questionIds.length }
    }
    if (store.select) {
      const result = await store.select(scope.owner, ids, { strategy, seed, sampleSize, questionIds, documentIds })
      selected = result.rows
      eligible = result.eligible
    } else {
      const qs = questionIds && new Set(questionIds), docs = documentIds && new Set(documentIds)
      const pool = (await subset(app, scope, ids)).filter(q => (!qs || qs.has(q.id)) && (!docs || docs.has(q.documentId)))
      eligible = pool.length
      selected = seed ? sampled(pool, strategy, seed, sampleSize) : pool
    }
    if (questionIds) ensure(selected.length === questionIds.length, 409, 'selectionChanged')
    if (documentIds) ensure(new Set(selected.map(q => q.documentId)).size === documentIds.length, 409, 'selectionChanged')
  }
  if (preview) return { total: selected.length }
  ensure(!input.expectedCount || selected.length === input.expectedCount, 409, 'selectionChanged')
  ensure(selected.length, 409, 'emptySet')
  return { resolved, questions: selected.map(pick), meta: { strategy: strategy ?? 'full', requested: sampleSize,
    eligible, seed, sourceRunId, targeted: !!source?.targeted || ['missed','retry','resume'].includes(strategy),
    configRevision: cfg.revision } }
}
