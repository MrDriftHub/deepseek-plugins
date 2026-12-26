import { scope, tracked } from './transport/audit.js'
import { access } from './authorization/access.js'
import { characters, observe } from './transport/events.js'
import { resolveScope } from './search/scope.js'
import { retrievalConfig } from './search/trace.js'
import { generationOf, requireValue, string } from './contracts/state.js'
import { webPreviewUrl } from './preview/links.js'

export const retrievalKey = 'rag.retrieval'

// Keep the Host contract independent of the internal repository and Web settings.
// The library projection contains only scalar values, never a live storage row.
function libraryView({ id, name, description, visibility, owned, enabled, count, closing, deleting }) {
  return { id, name, description, visibility, owned, enabled, count, closing, deleting }
}

// Resolve references only against the current published index and this Peer.
// In particular, an old evaluation must not grant access to removed documents.
function published(service, actor, libraryId, id) {
  try {
    const doc = service.document(actor, id)
    return doc.libraryId === libraryId ? doc : undefined
  } catch (error) {
    if (error.status !== 404) throw error
  }
}

// A single call loads one batch from one library, even when several
// references resolve to the same document. Never publish the references.
function evaluationContext(service, actor, input) {
  const identifier = value => typeof value === 'string' && /^[a-f0-9-]{36}$/.test(value) ? value : undefined
  return scope(service, actor, 'Evaluation', { runId: identifier(input?.runId), taskId: identifier(input?.taskId) })
}

async function readChunks(ctx, service, peer, input, metrics) {
  metrics.stage = 'authorize'
  const { actor, check } = access(ctx, service, peer, undefined, input?.signal)
  const libraryId = string(input?.libraryId, 36, '知识库 ID')
  const refs = input?.references
  requireValue(Array.isArray(refs) && refs.length <= 50, 400, '片段列表无效')
  return tracked(evaluationContext(service, actor, input), 'chunks.read', '知识库', libraryId,
    { libraryId, purpose: input.purpose, references: refs.map(ref => ({ documentId: ref?.documentId, chunkId: ref?.chunkId })) }, async () => {
      service.library(actor, libraryId)
      metrics.libraryId = libraryId
      metrics.stage = 'read'
      const valid = refs.map(ref => {
        const documentId = string(ref?.documentId, 36, '文档 ID')
        const chunkId = string(ref?.chunkId, 52, '片段 ID')
        requireValue(/^[a-f0-9-]{36}\/(0|[1-9]\d{0,8})$/.test(chunkId), 400, '片段 ID 无效')
        return { documentId, chunkId }
      })
      const resolve = ({ documentId, chunkId }) => {
        const doc = published(service, actor, libraryId, documentId)
        return doc && generationOf(doc) === chunkId.split('/')[0] ? doc : undefined
      }
      const keys = valid.filter(resolve).map(ref => ref.chunkId)
      const chunks = keys.length ? await service.chunks.hydrate(keys) : new Map()
      check()
      service.library(actor, libraryId)
      let total = 0
      const rows = valid.map(ref => {
        const doc = resolve(ref), chunk = chunks.get(ref.chunkId)
        if (!doc || !chunk) return null
        total += characters(chunk.text)
        return { name: doc.name, text: chunk.text }
      })
      metrics.characters = total
      metrics.hasMore = false
      return rows
    })
}

function searchOptions(options) {
  if (options === undefined) return
  requireValue(options && typeof options === 'object' && !Array.isArray(options) &&
    Object.keys(options).every(key => ['mode', 'limit', 'revision', 'rerank'].includes(key)), 400, '检索参数无效')
  const { mode, limit, revision, rerank } = options
  requireValue(mode === undefined || ['hybrid', 'vector', 'text'].includes(mode), 400, '检索模式无效')
  requireValue(limit === undefined || (Number.isInteger(limit) && limit >= 1 && limit <= 50), 400, '返回片段数无效')
  requireValue(revision === undefined || typeof revision === 'string', 400, '配置版本无效')
  requireValue(rerank === undefined || rerank === false, 400, '重排选项无效')
  return { mode, limit, revision, rerank }
}

export function retrievalService(ctx, service) {
  return {
    supportsContextChunks: true,
    async listLibraries(peer, options) {
      const { actor } = access(ctx, service, peer, undefined, options?.signal)
      return service.list(actor, options?.includeCounts !== false).map(libraryView)
    },
    async resolveScope(peer, input = {}) {
      const { actor, check } = access(ctx, service, peer, undefined, input?.signal)
      requireValue(input && typeof input === 'object' && !Array.isArray(input), 400, '检索范围无效')
      const opened = input.libraryId === undefined ? undefined : string(input.libraryId, 36, '知识库 ID')
      const scope = await resolveScope(service, actor, input, opened)
      check()
      return scope
    },
    async getLibrary(peer, id) {
      const { actor } = access(ctx, service, peer)
      const library = service.library(actor, string(id, 36, '知识库 ID'))
      return libraryView(service.list(actor).find(item => item.id === library.id))
    },
    async listDocuments(peer, input) {
      const { actor, check } = access(ctx, service, peer, undefined, input?.signal)
      requireValue(input && typeof input === 'object' && !Array.isArray(input), 400, '文档查询参数无效')
      const libraryId = string(input.libraryId, 36, '知识库 ID')
      const { documents, page, pageSize, total } = await service.documentPage(
        actor, libraryId, input.page, input.pageSize ?? 20, input.query,
      )
      check()
      service.library(actor, libraryId)
      return { documents: documents.map(({ id, name }) => ({ id, libraryId, name })), page, pageSize, total }
    },
    async getConfig(peer) {
      access(ctx, service, peer)
      return retrievalConfig(service.repo.settings.get())
    },
    async resolveDocuments(peer, input) {
      const { actor } = access(ctx, service, peer, undefined, input?.signal)
      const libraryId = string(input?.libraryId, 36, '知识库 ID')
      const ids = input?.documentIds
      requireValue(Array.isArray(ids) && ids.length <= 100, 400, '文档列表无效')
      service.library(actor, libraryId)
      const documents = []
      for (const id of new Set(ids)) {
        const doc = published(service, actor, libraryId, string(id, 36, '文档 ID'))
        if (doc) documents.push({ id: doc.id, name: doc.name })
      }
      return documents
    },
    // Only indexed passages have contiguous ordinals starting at zero. Context
    // parents follow them and are deliberately excluded from the searchable count.
    async listDocumentChunks(peer, input) {
      const { actor, check } = access(ctx, service, peer, undefined, input?.signal)
      const libraryId = string(input?.libraryId, 36, '知识库 ID')
      const documentId = string(input?.documentId, 36, '文档 ID')
      const doc = published(service, actor, libraryId, documentId)
      requireValue(doc, 404, '文档不可用')
      const generation = generationOf(doc)
      const view = input.view ?? 'indexed'
      requireValue(view === 'indexed' || view === 'context', 400, '片段视图无效')
      const count = await service.chunks.count(generation)
      let chunkIds = Array.from({ length: count }, (_, i) => generation + '/' + i)
      if (view === 'context' && doc.chunking?.strategy === 'parent-child') {
        // Follow the published generation's references in document order, before sampling.
        check()
        const parents = await service.chunks.parentKeys(chunkIds)
        const ordered = chunkIds.map(id => parents.get(id))
        requireValue(ordered.every(id => id?.startsWith(generation + '/') && Number(id.split('/')[1]) >= count),
          409, '父块引用不完整')
        chunkIds = [...new Set(ordered)]
      }
      check()
      const current = published(service, actor, libraryId, documentId)
      requireValue(current && generationOf(current) === generation, 409, '文档已更新')
      return { name: current.name, chunkIds }
    },
    async readChunks(peer, input) {
      // Purpose is a server-side label only. It never changes library access.
      const purpose = input?.purpose
      const source = purpose === 'generation' || purpose === 'report' ? purpose : 'plugin'
      return observe(service, 'read', source, input?.signal, metrics => readChunks(ctx, service, peer, input, metrics))
    },
    async search(peer, input) {
      const { actor, check, signal } = access(ctx, service, peer, undefined, input?.signal)
      requireValue(input && typeof input === 'object' && !Array.isArray(input), 400, '检索参数无效')
      const { query, libraryId, libraryIds, detailed = false } = input
      requireValue(typeof detailed === 'boolean', 400, '检索明细参数无效')
      // An explicit library follows the library page. Otherwise use only the
      // caller's enabled libraries, as on the knowledge base home page.
      const opened = libraryId === undefined ? undefined : string(libraryId, 36, '知识库 ID')
      const context = evaluationContext(service, actor, input)
      const overrides = searchOptions(input.overrides)
      return tracked(context, 'search', '知识库', opened, { query, libraryId, libraryIds, detailed, overrides }, async () => {
        const result = await service.search(actor, { query, libraryIds }, check, signal, opened, true, {
          source: 'evaluation', detailed, overrides, details: context.details,
        })
        check()
        return {
          ...result,
          results: result.results.map(({ path, ...hit }) => ({ ...hit, url: webPreviewUrl(hit.id, hit.page) })),
        }
      })
    },
  }
}
