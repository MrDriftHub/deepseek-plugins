import { randomUUID } from 'node:crypto'
import { filterReferences, documentKey, idAndName, listDocuments, reference, resolveNames } from './documents.js'
import { available, canMonitor, principal, revalidate } from './access.js'
import { ensure, inScope, paginate, validate } from './protocol.js'
import { windowFor, fileDashboard } from './reports/dashboard.js'
import { queryReport, summary } from './reports/results.js'
import { defaultPrompt, generate, modelOptions, saveGenerated } from './generation/questions.js'
import { Batches } from './generation/batches.js'
import { candidates, plan } from './evaluation/selection.js'
import { Runs } from './evaluation/runs.js'

export class Evaluation {
  constructor(domain, auth, rag, warn, models = () => ({}), can = () => false, audit) {
    this.audit = audit
    this.can = can
    this.models = models
    this.generating = new Set()
    this.batches = new Batches(warn)
    this.domain = domain
    this.auth = auth
    this.rag = rag
    this.questions = domain.table('questions')
    this.runs = new Runs(domain.table('runs'), warn)
    this.stop = new AbortController()
    this.tail = Promise.resolve()
  }
  async dataset(scope) {
    if (this.questions.list) return this.questions.list(scope)
    return [...this.questions.entries()].map(([, question]) => question)
      .filter(q => inScope(q, scope) && scope.libraries.has(q.libraryId)).sort((a, b) => b.created - a.created || b.id.localeCompare(a.id))
  }
  async existing(scope, id) {
    return this.questions.existing ? this.questions.existing(scope, id) : this.dataset(scope)
  }
  async execute(peer, raw, cancelled, event) {
    const input = validate(raw)
    if (event) {
      event.requestData = input
      event.details = { taskId: input.jobId, runId: input.runId }
    }
    const actor = principal(this.auth, peer, this.can, input.action)
    if (event) event.actorId = actor.owner
    const lifetime = this.stop.signal
    const signal = AbortSignal.any([lifetime, peer.signal, ...(cancelled ? [cancelled] : [])])
    const check = () => {
      lifetime.throwIfAborted()
      revalidate(this.auth, peer, actor)
    }
    const { rag } = this
    signal.throwIfAborted()
    const { libraryId } = input
    const authorize = async () => {
      signal.throwIfAborted()
      const list = await rag.listLibraries(peer, { includeCounts: false, signal })
      const libraries = new Map(list.filter(available).map(lib => [lib.id, lib]))
      ensure(!libraryId || libraries.has(libraryId), 403, 'denied')
      check()
      return libraries
    }
    if (input.action === 'libraries') {
      const { access } = actor
      const cfg = access.create || access.dashboard ? await rag.getConfig(peer) : {}
      const list = await authorize()
      const { mode, limit, textCandidates, vectorCandidates } = cfg
      const libraries = access.dashboard || access.questions || access.create
        ? Array.from(list.values(), lib => ({ ...idAndName(lib), enabled: lib.enabled })) : []
      const monitoring = {
        global: access.global, libraries: [...list.values()].filter(lib => canMonitor(actor, lib)).map(idAndName),
      }
      return { libraries, config: access.create ? { mode, limit, textCandidates, vectorCandidates } : { limit }, monitoring }
    }
    const scope = { owner: actor.owner, peer, libraryId, lifetime, signal, check, rag,
      audit: this.audit, taskId: input.jobId, runId: input.runId }
    if (input.action === 'generation') return this.batches.status(scope)
    if (['save', 'dismissGeneration', 'saveGenerated', 'remove', 'run', 'cancel', 'removeRun'].includes(input.action)) {
      // Serialize revision checks + writes. The long-running search is outside the queue.
      const work = this.tail.then(async () => {
        const result = await this.mutate({ ...scope, libraries: await authorize() }, input, event)
        check()
        return result
      })
      this.tail = work.catch(() => {})
      return work
    }
    const libraries = await authorize()
    const result = await this.query({ ...scope, libraries }, input)
    const current = await authorize()
    for (const id of libraries.keys()) ensure(current.has(id), 403, 'denied')
    return result
  }
  async mutate(scope, input, event) {
    const { action, runId, id, query, expected, documentId } = input
    const { owner, libraryId, check, signal } = scope
    if (action === 'dismissGeneration') {
      const job = this.batches.find(owner, input.jobId)
      this.batches.clear(owner, job)
      return {}
    }
    if (action === 'saveGenerated') {
      const questions = await this.existing(scope, documentId)
      const job = input.jobId && this.batches.find(owner, input.jobId)
      if (job) {
        ensure(job.draft && job.libraryId === libraryId && job.documentId === documentId &&
          input.items.every(row => job.draft.items.some(q => q.chunkId === row.chunkId)), 409, 'changedSource')
      }
      const result = await saveGenerated(scope, input, this.questions, questions, event)
      if (job) this.batches.clear(owner, job)
      return result
    }
    if (action === 'run') {
      ensure(!this.runs.current({ ...scope, libraryId: undefined }), 409, 'busy')
      const cfg = await scope.rag.getConfig(scope.peer)
      return this.runs.start(scope, input, await plan(this, scope, input, cfg), cfg)
    }
    if (action === 'cancel') return this.runs.cancel(scope, runId)
    if (action === 'removeRun') return this.runs.remove(scope, runId)
    const previous = id && await this.questions.get(id, scope)
    if (id) {
      ensure(previous?.owner === owner && scope.libraries.has(previous.libraryId) &&
        (action === 'save' || inScope(previous, scope)), 404, 'gone')
      ensure(previous.revision === input.revision, 409, 'conflict')
      if (event) event.beforeData = previous
    }
    if (action === 'remove') {
      check()
      await this.questions.delete(id, scope, input.revision)
      return {}
    }
    const docs = await resolveNames(scope, [input])
    signal.throwIfAborted()
    check()
    ensure(docs.has(documentKey(input)), 409, 'invalidDocument')
    const key = id || randomUUID()
    const next = { id: key, query, documentId, expected, libraryId, owner,
      revision: randomUUID(), created: previous?.created ?? Date.now() }
    await this.questions.put(key, next, previous)
    if (event) event.afterData = next
    return { id: key }
  }
  async query(scope, input) {
    const { libraries } = scope
    const { action } = input
    if (action === 'documents') return listDocuments(scope, input)
    if (action === 'candidates') return candidates(this, scope, input)
    if (action === 'estimate') return plan(this, scope, input, await scope.rag.getConfig(scope.peer))
    if (action === 'models') return { ...await modelOptions(this.models(), scope.signal), defaultPrompt }
    if (action === 'reviewGeneration') return this.batches.review(scope, input.jobId)
    if (action === 'generate') {
      ensure(!this.generating.has(scope.owner) && !this.batches.jobs.has(scope.owner), 409, 'generating')
      const produce = async task => generate(task, input, this.models(), await this.existing(task, input.documentId))
      if (input.background) return this.batches.start(scope, input, produce)
      this.generating.add(scope.owner)
      try {
        return await produce(scope)
      } finally { this.generating.delete(scope.owner) }
    }
    const datasetScope = action === 'dashboard' ? { ...scope, libraryId: undefined } : scope
    const current = this.runs.current(datasetScope)?.run
    const fullList = !this.questions.counts || (action === 'questions' && !this.domain.page)
    const questions = fullList ? await this.dataset(datasetScope) : []
    const counts = fullList ? {} : await this.questions.counts(datasetScope)
    for (const q of questions) counts[q.libraryId] = (counts[q.libraryId] || 0) + 1
    const count = Object.values(counts).reduce((a,b) => a+b, 0)
    const base = { count, counts, active: current ? summary(current, libraries) : null }
    if (action === 'dashboard') {
      const range = windowFor(input.days)
      const data = this.domain.dashboard ? await this.domain.dashboard(scope, input, range)
        : fileDashboard(scope, input, await this.runs.list({ ...scope, libraryId: undefined }), range)
      return { ...base, ...data }
    }
    if (action === 'questions') {
      const local = !this.domain.page && await filterReferences(scope, questions, input)
      const page = local ? paginate(local.filtered, input) : await this.domain.page(scope, input, null, resolveNames)
      const docs = local?.docs ?? await resolveNames(scope, page.items)
      return { ...base, ...page, items: page.items.map(q => ({ id: q.id, revision: q.revision, ...reference(q, docs, libraries) })) }
    }
    return { ...base, ...await queryReport(scope, input, this.runs, this.domain) }
  }
  async close() {
    this.stop.abort()
    await this.tail
    await this.batches.close()
    await this.runs.close()
    await this.domain.close()
  }
}
