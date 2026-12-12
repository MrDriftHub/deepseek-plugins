import { matches } from './protocol.js'

export const documentKey = row => row.libraryId + '/' + row.documentId
export const idAndName = ({ id, name }) => ({ id, name })

export async function listDocuments(scope, input) {
  const { peer, rag, libraryId, signal } = scope
  const { keyword, page, pageSize } = input
  const list = await rag.listDocuments(peer, { libraryId, query: keyword, page, pageSize, signal })
  const items = list.documents.map(idAndName)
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
        items.push(idAndName(hit))
        seen.add(hit.id)
      }
    } catch (error) {
      if (signal.aborted || [401, 403, 404].includes(error.status)) throw error
      incomplete = true
    }
  }
  return { items, more: list.total > page * pageSize, incomplete }
}

// Resolve only accessible documents, in batches scoped to one knowledge base.
export async function resolveNames({ rag, peer, signal, libraries }, rows) {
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

// Public chunk handles contain the published generation, even when the
// expected document did not occur among the Top K hits. Never read its body.
export async function documentGeneration(scope, row) {
  const { libraryId, documentId } = row
  try {
    const out = await scope.rag.listDocumentChunks(scope.peer, { libraryId, documentId, signal: scope.signal })
    return out.chunkIds[0]?.split('/')[0]
  } catch (error) {
    if (error.status === 404 || error.status === 409) return undefined
    throw error
  }
}

function selected(rows, { keyword, filter }, docs) {
  return rows.filter(row => (!filter || filter === 'all' ||
    (filter === 'error' ? !!row.error : !row.error && !row.rank)) &&
    (!keyword || matches(row.query, keyword) || matches(row.expected, keyword) ||
      matches(docs.get(documentKey(row)) ?? '', keyword)))
}

// The filename is resolved at read time. A paged view without a keyword
// only resolves the visible rows, including for very large test sets.
export async function filterReferences(scope, rows, input) {
  const docs = input.keyword ? await resolveNames(scope, rows) : undefined
  const filtered = selected(rows, input, docs)
  return { filtered, docs }
}

export function reference(row, docs, libraries) {
  const { query, documentId, expected, libraryId } = row
  return { query, documentId, expected, libraryId, library: libraries.get(libraryId)?.name ?? null,
    document: docs.get(documentKey(row)) ?? null }
}
