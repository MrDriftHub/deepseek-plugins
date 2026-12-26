import { errorCode, record } from '../audit.js'
import { randomUUID } from 'node:crypto'
import { documentGeneration, documentKey } from '../documents.js'
import { ensure, inScope } from '../protocol.js'

const normalize = text => text.normalize('NFKC').toLowerCase().replace(/\s+/gu, '')

// Compare the returned passage itself, not a document title, heading or score.
// Store the parent reference only when its text provided the match.
export function grade(question, results) {
  const wanted = normalize(question.expected)
  let rank = 0
  const hits = results.map((hit, index) => {
    let chunkId = hit.chunkId
    if (!rank && hit.libraryId === question.libraryId && hit.id === question.documentId && wanted) {
      if (normalize(hit.text).includes(wanted)) rank = index + 1
      else if (hit.parentChunkId && hit.context && normalize(hit.context).includes(wanted)) {
        rank = index + 1
        chunkId = hit.parentChunkId
      }
    }
    return { libraryId: hit.libraryId, documentId: hit.id, chunkId }
  })
  return { hits, rank }
}

export function maximum(config, mode) {
  return Math.min(50, mode === 'vector' ? 50 : config.textCandidates,
    mode === 'text' ? 50 : config.vectorCandidates)
}
function sameScope(actual, expected) {
  const ids = actual?.libraryIds
  return Array.isArray(ids) && ids.length === expected.size && new Set(ids).size === expected.size &&
    ids.every(id => expected.has(id))
}

// A task belongs to the admitting login session, not the initiating HTTP
// connection. Changing tabs is harmless; signing out cancels pending work.
export class Runs {
  constructor(table, warn) {
    this.table = table
    this.warn = warn
    this.active = new Map()
  }
  async recover() {
    if (this.table.recover) return this.table.recover()
    for (const [id, run] of [...this.table.entries()]) {
      if (run.status === 'running') await this.table.put(id, { ...run, status: 'interrupted' })
    }
  }
  current(scope) {
    const job = this.active.get(scope.owner)
    return inScope(job?.run, scope) ? job : undefined
  }
  snapshot(scope, stored) {
    const current = this.current(scope)?.run
    if (current?.id === stored.id) return { ...current, rows: current.rows.slice() }
    // The final write and its fallback can both fail if storage goes down.
    // A record with no live worker must never offer an impossible stop action.
    return stored.status === 'running' ? { ...stored, status: 'interrupted' } : stored
  }
  async list(scope) {
    if (this.table.list) return (await this.table.list(scope)).filter(run => inScope(run, scope)).map(run => this.snapshot(scope, run))
    const runs = []
    for (const [, data] of this.table.entries()) {
      if (inScope(data, scope)) runs.push(this.snapshot(scope, data))
    }
    return runs.sort((a, b) => b.started - a.started || b.id.localeCompare(a.id))
  }
  async get(scope, id) {
    const run = await this.table.get(id, scope)
    ensure(inScope(run, scope), 404, 'gone')
    return this.snapshot(scope, run)
  }
  async start(scope, input, { questions, resolved, meta }, cfg) {
    const { owner, libraryId, check } = scope
    ensure(!this.active.has(owner), 409, 'busy')
    ensure(questions.length, 409, 'emptySet')
    const { mode, limit } = input
    ensure(limit <= maximum(cfg, mode), 400, 'candidateLimit')
    scope.signal.throwIfAborted()
    check()
    const run = { ...meta, id: randomUUID(), owner, ...(libraryId && { libraryId }), scope: resolved, started: Date.now(), mode, limit,
      rerank: !!cfg.rerankModel, total: questions.length, rows: [], status: 'running' }
    if (this.table.begin) await this.table.begin(run, questions, cfg)
    else {
      run.snapshots = questions
      await this.table.put(run.id, run)
    }
    const job = { run, controller: new AbortController() }
    this.active.set(owner, job)
    job.work = this.execute({ ...scope, runId: run.id }, job, questions, cfg.revision, input.strategy)
      .catch(() => { this.warn('测评结果保存失败') })
      .finally(() => this.active.delete(owner))
    return { id: run.id }
  }
  async execute(scope, job, questions, revision, inputStrategy) {
    const { rag, check, peer, lifetime } = scope
    const { id, mode, limit, libraryId: legacyId, scope: snapshot } = job.run
    const enabled = new Set(snapshot.libraryIds)
    const target = legacyId ? { libraryId: legacyId } : { libraryIds: snapshot.libraryIds }
    const signal = AbortSignal.any([job.controller.signal, lifetime, peer.signal])
    const rows = []
    let stopCode
    let status = 'completed'
    const generations = new Map()
    const started = performance.now()
    const retrieve = async (q, no) => {
      const { id: questionId, revision: questionRevision, query, expected, documentId, libraryId } = q
      signal.throwIfAborted()
      check()
      await this.table.running?.(id, no)
      const row = { questionId, questionRevision, query, expected, documentId, libraryId, hits: [], rank: 0, ms: 0, degraded: [] }
      const docs = await rag.resolveDocuments(peer, { libraryId, documentIds: [documentId], signal })
      if (!docs.some(doc => doc.id === documentId)) {
        row.error = 'unavailable'
        return { row }
      }
      if (inputStrategy && rag.listDocumentChunks) {
        const key = documentKey(q)
        if (!generations.has(key)) generations.set(key, documentGeneration({ ...scope, signal }, q))
        row.sourceGeneration = await generations.get(key)
      }
      signal.throwIfAborted()
      check()
      const start = performance.now()
      try {
        const out = await rag.search(peer, { ...target, query, runId: id, detailed: true, signal, overrides: { mode, limit, revision } })
        row.ms = Math.round(performance.now() - start)
        const config = out.details?.config
        if (!sameScope(out.scope, enabled) || config?.revision !== revision || config.mode !== mode || config.limit !== limit)
          return { changed: true }
        const hits = out.results.slice(0, limit)
        ensure(hits.every(hit => enabled.has(hit.libraryId)), 403, 'denied')
        Object.assign(row, grade(row, hits))
        row.degraded = out.details.degraded.filter(stage => ['vector', 'embedding', 'rerank'].includes(stage))
        return { row, raw: out }
      } catch (error) {
        if (signal.aborted || [401, 403, 404].includes(error.status)) throw error
        if ((await rag.getConfig(peer)).revision !== revision) return { changed: true }
        row.ms = Math.round(performance.now() - start)
        row.error = error.name === 'TimeoutError' ? 'timeout' : error.status === 409 ? 'index' : 'search'
        return { row }
      }
    }
    const request = { ...target, mode, limit, revision, strategy: inputStrategy }
    const fetchRow = async (question, no) => {
      const start = performance.now()
      let result, failure
      try {
        result = await retrieve(question, no)
        failure = result.changed ? 'changed' : result.row.error
        return result
      } catch (error) {
        failure = errorCode(error)
        throw error
      } finally {
        record(scope, 'run.question', '测评问题', question.id, { ...request, no, question },
          { row: result?.row, results: result?.raw?.results, error: failure }, start, failure)
      }
    }
    // Limit parallel retrieval. Commit in question order so in-progress pages
    // and a resumed suffix always refer to the same frozen sample.
    const width = inputStrategy ? 3 : 1
    try {
      batches: for (let i = 0; i < questions.length; i += width) {
        const batch = await Promise.allSettled(questions.slice(i, i + width).map((q, j) => fetchRow(q, i + j + 1)))
        for (const result of batch) {
          signal.throwIfAborted()
          check()
          if (result.status === 'rejected') throw result.reason
          const { changed, row, raw } = result.value
          if (changed) { status = 'changed'; break batches }
          await this.table.record?.(job.run, rows.length + 1, row, raw)
          rows.push(row)
          job.run.rows = rows
        }
      }
      if (status === 'completed' && rows.some(row => row.error))
        status = rows.every(row => row.error) ? 'failed' : 'partial'
    } catch (error) {
      status = job.controller.signal.aborted ? 'cancelled' : 'interrupted'
      if ([401,403,404].includes(error.status) || peer.signal.aborted) stopCode = 'access'
      else if (lifetime.aborted) stopCode = 'shutdown'
      else if (status === 'interrupted') this.warn('测评任务中断，已保留提交的逐题结果')
    }
    const result = { ...job.run, rows, status }
    let failure = stopCode ?? (status === 'completed' ? undefined : status)
    try {
      if (this.table.finish) await this.table.finish({ ...result, stopCode })
      else await this.table.put(id, result)
    } catch (error) {
      failure = 'storage'
      if (!this.table.finish) await this.table.put(id, { ...result, rows: [], status: 'failed' }).catch(() => {})
      throw error
    } finally {
      record(scope, 'run.finish', '测评任务', id, request, { rows, status, stopCode, error: failure }, started, failure)
    }
  }
  async cancel(scope, id) {
    const task = this.current(scope)
    ensure(task && task.run.id === id, 409, 'gone')
    task.controller.abort()
    await task.work
    return {}
  }
  async remove(scope, id) {
    await this.get(scope, id)
    ensure(this.current(scope)?.run.id !== id, 409, 'busy')
    scope.check()
    await this.table.delete(id, scope)
    return {}
  }
  async close() {
    await Promise.allSettled([...this.active.values()].map(task => task.work))
  }
}
