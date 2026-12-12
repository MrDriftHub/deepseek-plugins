import { access } from './access.js'
import { retrievalConfig } from './search/trace.js'
import { requireValue, string } from './state.js'
import { webPreviewUrl } from './preview/links.js'

export const retrievalKey = 'rag.retrieval.v1'

// Keep the Host contract independent of the internal repository and Web settings.
// The library projection contains only scalar values, never a live storage row.
function libraryView({ id, name, description, visibility, owned, enabled, count, closing, deleting }) {
  return { id, name, description, visibility, owned, enabled, count, closing, deleting }
}

export function retrievalService(ctx, service) {
  return {
    version: 1,
    async listLibraries(peer) {
      const { actor } = access(ctx, service, peer)
      return service.list(actor).map(libraryView)
    },
    async getLibrary(peer, id) {
      const { actor } = access(ctx, service, peer)
      const library = service.library(actor, string(id, 36, '知识库 ID'))
      return libraryView(service.list(actor).find(item => item.id === library.id))
    },
    async getConfig(peer) {
      access(ctx, service, peer)
      return retrievalConfig(service.repo.settings.get())
    },
    async search(peer, input) {
      const { actor, check, signal } = access(ctx, service, peer, undefined, input?.signal)
      requireValue(input && typeof input === 'object' && !Array.isArray(input), 400, '检索参数无效')
      const { query, libraryId, detailed = false } = input
      requireValue(typeof detailed === 'boolean', 400, '检索明细参数无效')
      // An explicit library follows the library page. Otherwise use only the
      // caller's enabled libraries, as on the knowledge base home page.
      const opened = libraryId === undefined ? undefined : string(libraryId, 36, '知识库 ID')
      const result = await service.search(actor, { query }, check, signal, opened, true, {
        source: 'evaluation', detailed,
      })
      check()
      return {
        ...result,
        results: result.results.map(({ path, ...hit }) => ({ ...hit, url: webPreviewUrl(hit.id, hit.page) })),
      }
    },
  }
}
