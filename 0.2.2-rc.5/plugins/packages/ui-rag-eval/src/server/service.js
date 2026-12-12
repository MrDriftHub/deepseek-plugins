import { randomUUID } from 'node:crypto'
import { documentKey, ensure, inScope, matches, paginate, scopeView, selected, summary, validate } from './protocol.js'
import { windowFor, fileDashboard } from './dashboard.js'
import { defaultPrompt, generate, modelOptions, saveGenerated } from './generation.js'
import { Batches } from './batches.js'
import { candidates, plan } from './selection.js'
import { Runs } from './runs.js'

function principal(auth, peer) {
  ensure(peer?.principal?.kind === 'dshAccount' && peer.signal instanceof AbortSignal && !peer.signal.aborted, 401, 'login')
  const identity = auth.identityOf(peer)
  ensure(identity, 401, 'login')
  const { user, session, authorization } = identity
  ensure(authorization.capabilities.includes('system.self.access'), 403, 'denied')
  return { owner: user.id, sessionId: session.id, version: authorization.version }
}

const available = library => library && !library.closing && !library.deleting
const project = ({ id, name }) => ({ id, name })
const modes = { text: '全文检索', vector: '向量检索', hybrid: '混合检索' }

async function documents(scope, input) {
  const { peer, rag, libraryId, signal } = scope
  const { keyword, page, pageSize } = input
  const list = await rag.listDocuments(peer, { libraryId, query: keyword, page, pageSize, signal })
  const items = list.documents.map(project)
  let incomplete = false
  // Exhaust the filename matches first. The supplementary list is bounded
  // and appears once; it cannot bypass the library or send input to a model.
  if (keyword && list.page === page && list.total <= page * pageSize) {
    try {
      const cfg = await rag.getConfig(peer)
      const out = await rag.search(peer, { libraryId, query: keyword, signal,
        overrides: { mode: 'text', limit: Math.min(12, cfg.textCandidates), rerank: false } })
      const seen = new Set(items.map(doc => doc.id))
      for (const hit of out.results) {
        if (hit.libraryId !== libraryId || seen.has(hit.id)) continue
        items.push(project(hit))
        seen.add(hit.id)
      }
    } catch (error) {
      if (signal.aborted || [401, 403, 404].includes(error.status)) throw error
      incomplete = true
    }
  }
  return { items, more: list.total > page * pageSize, incomplete }
}

// Calls into RAG stay library-scoped for document and passage reads.
// Reassemble interleaved results at their original global rank.
async function names({ rag, peer, signal, libraries }, rows) {
  const names = new Map()
  for (const [libraryId, group] of Map.groupBy(rows, row => row.libraryId)) {
    if (!libraries.has(libraryId)) continue
    const ids = [...new Set(group.map(row => row.documentId))]
    for (let offset = 0; offset < ids.length; offset += 100) {
      signal.throwIfAborted()
      const docs = await rag.resolveDocuments(peer, {
        libraryId, documentIds: ids.slice(offset, offset + 100), signal,
      })
      for (const doc of docs) names.set(documentKey({ libraryId, documentId: doc.id }), doc.name)
    }
  }
  return names
}

async function passages({ rag, peer, signal, libraries }, hits) {
  const result = Array(hits.length).fill(null)
  for (const [libraryId, group] of Map.groupBy(hits.entries(), ([, hit]) => hit.libraryId)) {
    const library = libraries.get(libraryId)
    if (!library) continue
    const references = group.map(([, { documentId, chunkId }]) => ({ documentId, chunkId }))
    const chunks = await rag.readChunks(peer, { libraryId, references, signal })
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

// The filename is resolved at read time. A paged view without a keyword
// only resolves the visible rows, including for very large test sets.
async function byKeyword(scope, rows, input) {
  const docs = input.keyword ? await names(scope, rows) : undefined
  const filtered = selected(rows, input, docs)
  return { filtered, docs }
}

function reference(row, docs, libraries) {
  const { query, documentId, expected, libraryId } = row
  return { query, documentId, expected, libraryId, library: libraries.get(libraryId)?.name ?? null,
    document: docs.get(documentKey(row)) ?? null }
}
function outcome(row, docs, libraries) {
  return { ...reference(row, docs, libraries), rank: row.rank, ms: row.ms, degraded: row.degraded,
    error: row.error, outside: row.outside, restricted: row.restricted }
}

export class Evaluation {
  constructor(domain, auth, rag, warn, models = () => ({})) {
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
  async execute(peer, raw, cancelled) {
    const actor = principal(this.auth, peer)
    const input = validate(raw)
    const lifetime = this.stop.signal
    const signal = AbortSignal.any([lifetime, peer.signal, ...(cancelled ? [cancelled] : [])])
    const check = () => {
      lifetime.throwIfAborted()
      const now = principal(this.auth, peer)
      ensure(now.owner === actor.owner && now.sessionId === actor.sessionId && now.version === actor.version, 403, 'denied')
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
      const cfg = await rag.getConfig(peer)
      const list = await authorize()
      const { mode, limit, textCandidates, vectorCandidates } = cfg
      const libraries = Array.from(list.values(), lib => ({ ...project(lib), enabled: lib.enabled }))
      return { libraries, config: { mode, limit, textCandidates, vectorCandidates } }
    }
    const scope = { owner: actor.owner, peer, libraryId, lifetime, signal, check, rag }
    if (input.action === 'generation') return this.batches.status(scope)
    if (['save', 'dismissGeneration', 'saveGenerated', 'remove', 'run', 'cancel', 'removeRun'].includes(input.action)) {
      // Serialize revision checks + writes. The long-running search is outside the queue.
      const work = this.tail.then(async () => {
        return this.mutate({ ...scope, libraries: await authorize() }, input)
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
  async mutate(scope, input) {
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
      const result = await saveGenerated(scope, input, this.questions, questions)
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
    }
    if (action === 'remove') {
      await this.questions.delete(id, scope, input.revision)
      return {}
    }
    const docs = await names(scope, [input])
    signal.throwIfAborted()
    check()
    ensure(docs.has(documentKey(input)), 409, 'invalidDocument')
    const key = id || randomUUID()
    await this.questions.put(key, { id: key, query, documentId, expected, libraryId, owner,
      revision: randomUUID(), created: previous?.created ?? Date.now() }, previous)
    return { id: key }
  }
  async query(scope, input) {
    const { libraries } = scope
    const { action, keyword, index } = input
    if (action === 'documents') return documents(scope, input)
    if (action === 'candidates') return candidates(this, scope, input, names)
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
      const local = !this.domain.page && await byKeyword(scope, questions, input)
      const page = local ? paginate(local.filtered, input) : await this.domain.page(scope, input, null, names)
      const docs = local?.docs ?? await names(scope, page.items)
      return { ...base, ...page, items: page.items.map(q => ({ id: q.id, revision: q.revision, ...reference(q, docs, libraries) })) }
    }
    if (action === 'tasks') {
      const tasks = (await this.runs.list(scope)).map(run => summary(run, libraries)).filter(run => matches([
        modes[run.mode], run.rerank ? '重排' : '', 'Top ' + run.limit, ...run.scope.libraries.map(l => l.name), run.mode,
        run.scope.kind === 'enabled' ? '全部已启用库' : '',
        new Date(run.started).toLocaleString('zh-CN'),
      ].join(' '), keyword))
      return { ...base, ...paginate(tasks, input) }
    }
    const history = action === 'detail' ? [] : await this.runs.list(scope)
    const selectedId = input.runId ?? history[0]?.id
    const run = selectedId && await this.runs.get(scope, selectedId)
    let page, known
    if (run && this.domain.page) {
      page = await this.domain.page(scope, input, run, names)
      page.items = reportRows({ ...run, rows: page.items }, libraries)
    } else {
      const local = await byKeyword(scope, reportRows(run, libraries), input)
      known = local.docs
      const { filtered } = local
      page = action === 'detail' ? { items: filtered.slice(index,index + 1), total: filtered.length } : paginate(filtered, input)
    }
    const docs = known ?? await names(scope, page.items)
    if (action === 'detail') {
      const [row] = page.items
      ensure(row, 404, 'gone')
      const hits = await passages(scope, row.hits.map(hit => ({ ...hit, libraryId: hit.libraryId ?? run.libraryId })))
      return { ...base, task: summary(run, libraries), total: page.total, index, row: outcome(row, docs, libraries), hits }
    }
    return { ...base, ...page, history: history.map(task => ({
      id: task.id, started: task.started, mode: task.mode, limit: task.limit,
      strategy: task.strategy ?? 'full', total: task.total, scope: scopeView(task, libraries),
    })), task: run ? summary(run, libraries) : null, items: page.items.map(row => outcome(row, docs, libraries)) }
  }
  async close() {
    this.stop.abort()
    await this.tail
    await this.batches.close()
    await this.runs.close()
    await this.domain.close()
  }
}
