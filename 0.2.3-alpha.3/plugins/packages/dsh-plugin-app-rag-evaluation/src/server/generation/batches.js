import { record } from '../audit.js'
import { randomUUID } from 'node:crypto'
import { ensure, EvaluationError } from '../protocol.js'
import { passages } from './questions.js'

// One live batch or pending review per account. Never retain chunks, filenames,
// credentials or the initiating HTTP request in a completed job.
export class Batches {
  constructor(warn) {
    this.warn = warn
    this.jobs = new Map()
  }

  start(scope, input, produce) {
    const { owner, libraryId, lifetime, peer } = scope
    ensure(!this.jobs.has(owner), 409, 'generating')
    const id = randomUUID()
    const job = { id, libraryId, documentId: input.documentId, count: input.count,
      controller: new AbortController(), status: 'running' }
    this.jobs.set(owner, job)
    // The submitting request can finish immediately. The authenticated peer
    // and plugin lifetime still govern all reads and the model request.
    const signal = AbortSignal.any([job.controller.signal, lifetime, peer.signal])
    job.done = this.run(job, { ...scope, signal, taskId: id }, produce)
    return { id }
  }

  async run(job, scope, produce) {
    const started = performance.now()
    let output
    try {
      const { items, used, total } = await produce(scope)
      scope.signal.throwIfAborted()
      scope.check()
      output = { items, used, total }
      job.draft = { items: items.map(({ query, chunkId }) => ({ query, chunkId })), used, total }
      job.status = 'ready'
    } catch (error) {
      if (job.controller.signal.aborted || scope.lifetime.aborted) return
      job.status = 'failed'
      job.error = scope.peer.signal.aborted || [401,403,404].includes(error?.status) ? 'denied'
        : error instanceof EvaluationError ? error.code : 'unavailable'
      this.warn?.('Batch generation ' + job.id + ' failed (' + job.error + ')')
    } finally {
      const status = job.status === 'running' ? 'cancelled' : job.status
      record(scope, 'generation.finish', '出题任务', job.id,
        { libraryId: job.libraryId, documentId: job.documentId, count: job.count },
        { status, ...output, error: job.error }, started, status === 'cancelled' ? status : job.error)
      if (this.jobs.get(scope.owner) === job) {
        job.expiry = setTimeout(() => this.clear(scope.owner, job), 30 * 60 * 1000)
        job.expiry.unref()
      }
    }
  }

  status({ owner }) {
    const job = this.jobs.get(owner)
    if (!job) return { job: null }
    const { id, status, error, count } = job
    return { job: { id, status, error, count, made: job.draft?.items.length } }
  }

  find(owner, id) {
    const job = this.jobs.get(owner)
    ensure(job && job.id === id, 409, 'batchExpired')
    return job
  }

  async review(scope, id) {
    const job = this.find(scope.owner, id)
    const { libraryId, documentId, draft } = job
    ensure(draft, 409, 'batchExpired')
    ensure(scope.libraries.has(libraryId), 403, 'denied')
    const request = { ...scope, libraryId }
    const [doc] = await scope.rag.resolveDocuments(scope.peer, {
      libraryId, documentIds: [documentId], signal: scope.signal,
    })
    ensure(doc, 409, 'changedSource')
    const rows = await passages(request, documentId, draft.items.map(item => item.chunkId))
    this.find(scope.owner, id)
    return { libraryId, document: { id: documentId, name: doc.name }, ...draft,
      items: draft.items.map((item, i) => ({ ...item, expected: rows[i].expected })) }
  }

  clear(owner, job) {
    if (this.jobs.get(owner) !== job) return
    this.jobs.delete(owner)
    clearTimeout(job.expiry)
    job.controller.abort()
  }

  async close() {
    const pending = []
    for (const [owner, job] of this.jobs) {
      this.clear(owner, job)
      pending.push(job.done)
    }
    await Promise.allSettled(pending)
  }
}
