import { canRead, generationOf, requireValue, rows, string } from '../state.js'
import { fileReference } from '../documents/originals.js'
import { embed, indexKey } from '../vectors/embeddings.js'
import { rerank } from './rerank.js'
import { fuse } from './retrieval.js'
import { retrievalConfig, SearchTrace } from './trace.js'

export function searchScope(service, user, libraryId, excluded, libraryAllowed) {
  if (service.repo.metadata)
    return service.chunks.searchScope(service.repo.metadata, user.id, libraryId, excluded, !!service.files.adopt, service.files.storage)

  const libraries = new Set(rows(service.repo.libraries)
    .filter((library) => libraryAllowed(library, excluded)).map((library) => library.id))
  const docs = rows(service.repo.docs).filter((doc) =>
    libraries.has(doc.libraryId) && service.published(doc) && canRead(doc, user.id))
  const byGeneration = new Map(docs.map((doc) => [generationOf(doc), doc.id]))
  const readable = [...byGeneration.keys()]
  return {
    hasChunks: () => service.chunks.hasAny(readable),
    searchText: (query, limit) => service.chunks.search(readable, query, limit),
    vectorGenerations: (key) => docs.filter((doc) => doc.indexKey === key).map(generationOf),
    hitDocuments: () => byGeneration,
  }
}

export async function searchDocuments(service, user, input, check, signal, openedLibraryId, withContext = false, trace) {
  const audit = trace && new SearchTrace(trace)
  try {
    return await retrieve(service, user, input, check, signal, openedLibraryId, withContext, audit)
  } finally {
    audit?.step()
  }
}

async function retrieve(service, user, input, check, signal, openedLibraryId, withContext, audit) {
  const query = string(input.query, 1000, '检索内容')
  const libraryId = openedLibraryId || input.libraryId
  check()
  signal.throwIfAborted()
  if (libraryId) {
    const library = service.library(user, libraryId)
    if (audit) audit.metrics.libraryId = library.id
  }
  const libraryAllowed = (library, excluded) =>
    canRead(library, user.id) && !library.deleting && !library.closing && (!libraryId || library.id === libraryId) &&
    (openedLibraryId || !excluded.has(library.id))
  const excluded = () => new Set(service.repo.excluded.get(user.id) || [])
  const scope = service.searchScope(user, libraryId, openedLibraryId ? new Set() : excluded(), libraryAllowed)
  const available = await scope.hasChunks()
  check()
  signal.throwIfAborted()
  const cfg = service.repo.settings.get()
  if (audit) audit.metrics.config = retrievalConfig(cfg)
  if (!available) return { results: [] }
  const options = cfg.retrieval,
    key = indexKey(cfg)
  const rankings = []
  if (options.mode !== 'vector') {
    audit?.step('text')
    const text = await scope.searchText(query, options.textCandidates)
    rankings.push(text)
    audit?.record('text', text)
  }
  let notice = ''
  if (options.mode !== 'text') {
    check()
    signal.throwIfAborted()
    audit?.step('vector')
    const generations = cfg.model.dimension ? await scope.vectorGenerations(key) : []
    if (generations.length) {
      try {
        audit?.step('embedding')
        const [vector] = await embed(cfg.model, await service.config.key(cfg.model), [query], signal, true)
        audit?.step('vector')
        const nearest = await service.vectorAccess.use(cfg.store, await service.config.key(cfg.store), (v) =>
          v.search(cfg.namespace, key, generations, vector, options.vectorCandidates),
        )
        rankings.push(nearest)
        audit?.record('vector', nearest)
      } catch (e) {
        signal.throwIfAborted()
        if (options.mode === 'vector') throw e
        audit?.metrics.degraded.push(audit.metrics.stage)
        notice = '向量检索暂不可用，本次使用全文检索'
      }
    } else {
      requireValue(options.mode !== 'vector', 409, '当前范围的向量索引尚未就绪')
      audit?.metrics.degraded.push('vector')
      notice = '向量索引尚未就绪，本次使用全文检索'
    }
  }
  check()
  signal.throwIfAborted()
  const mixed = rankings.length === 2
  if (mixed) audit?.step('fusion')
  let scoreKind = mixed ? '排序分' : options.mode === 'vector' ? '向量分' : '全文分'
  const weights =
    options.fusion === 'weighted-rrf'
      ? [1 - options.vectorWeight / 100, options.vectorWeight / 100]
      : undefined
  let order = mixed ? fuse(rankings, Infinity, weights) : rankings[0]
  if (mixed) audit?.record('fusion', order)
  audit?.step('hydrate')
  const hitDocuments = (ranking) => scope.hitDocuments(ranking.map((hit) => hit.key))
  const authorizedHits = (ranking, byGeneration) => {
    check()
    signal.throwIfAborted()
    const excludedNow = excluded()
    const documents = new Map()
    for (const { key } of ranking) {
      const generation = key.slice(0, key.lastIndexOf('/'))
      const doc = service.repo.docs.get(byGeneration.get(generation))
      if (service.published(doc) && canRead(doc, user.id) && generationOf(doc) === generation &&
          libraryAllowed(service.repo.libraries.get(doc.libraryId), excludedNow)) documents.set(key, doc)
    }
    return documents
  }
  // A zero-weight branch may contain hits absent from the fused list. Trace
  // them only on request, without changing rerank limits or hydrating bodies.
  const candidates = audit?.rankings && mixed && weights?.includes(0) ? rankings.flat() : order
  const beforeRead = authorizedHits(candidates, await hitDocuments(candidates))
  const forDetails = audit?.rankings && candidates.filter(hit => beforeRead.has(hit.key))
  order = order.filter((hit) => beforeRead.has(hit.key))
  const parents = await service.chunks.parentKeys([...beforeRead.keys()])
  const hasParents = order.some(hit => parents.has(hit.key))
  function uniqueParents(ranking) {
    const selected = [], seen = new Set()
    for (const hit of ranking) {
      const key = parents.get(hit.key) ?? hit.key
      if (seen.has(key)) continue
      seen.add(key)
      selected.push(hit)
      if (selected.length === options.limit) break
    }
    return selected
  }
  if (!cfg.rerank?.model) order = uniqueParents(order)
  else if (mixed && !hasParents) order = order.slice(0, Math.max(options.vectorCandidates, options.textCandidates))
  const hits = await service.chunks.hydrate(order.map(hit => hit.key))
  if (cfg.rerank?.model && order.length) {
    audit?.step('rerank')
    try {
      const secret = await service.config.key(cfg.rerank)
      // Resolve ordinals locally. Only freshly authorized text is sent to the ranker.
      const beforeRerank = authorizedHits(order, await hitDocuments(order))
      const eligible = order.filter(({ key }) => hits.has(key) && beforeRerank.has(key))
      if (!eligible.length) return { results: [], notice }
      const ranked = await rerank(
        cfg.rerank,
        secret,
        query,
        eligible.map(({ key }) => hits.get(key).text),
        hasParents ? eligible.length : options.limit,
        signal,
      )
      order = ranked.map(({ index, score }) => ({ key: eligible[index].key, score }))
      audit?.record('rerank', order)
      scoreKind = '重排分'
    } catch (e) {
      check()
      signal.throwIfAborted()
      audit?.metrics.degraded.push('rerank')
      notice = [notice, '重排暂不可用，已按检索得分返回'].filter(Boolean).join('。')
    }
  }
  audit?.step('finalize')
  const eligible = authorizedHits(order, await hitDocuments(order))
  const shortlist = uniqueParents(order.filter(hit => eligible.has(hit.key) && hits.has(hit.key)))
  const contextKeys = withContext ? shortlist.map(hit => parents.get(hit.key)).filter(Boolean) : []
  const contexts = contextKeys.length ? await service.chunks.hydrate(contextKeys) : new Map()
  const verify = forDetails || shortlist
  const beforeReturn = authorizedHits(verify, await hitDocuments(verify))
  const results = []
  const selected = []
  for (const { key: hitKey, score } of shortlist) {
    const hit = hits.get(hitKey),
      doc = hit && beforeReturn.get(hitKey)
    if (!doc || !Number.isFinite(score)) continue
    const parent = contexts.get(parents.get(hitKey))
    if (withContext && parents.has(hitKey) && parent?.role !== 'parent') continue
    const lib = service.library(user, doc.libraryId)
    if (audit) selected.push({ key: hitKey, score })
    results.push({
      id: doc.id,
      name: doc.name,
      library: lib.name,
      author: doc.author,
      text: hit.text,
      locator: hit.locator,
      ...(hit.page ? { page: hit.page } : {}),
      ...(parent ? { context: parent.text } : {}),
      score,
      scoreKind,
      path: fileReference(doc),
    })
  }
  audit?.publish(selected, beforeReturn, parents)
  return { results, notice }
}
