import { extension, requireValue, types } from './state.js'

export function previewPath(id, page) {
  const path = '/api/ui-rag/preview/' + encodeURIComponent(id)
  return Number.isSafeInteger(page) && page > 0 ? path + '#page=' + page : path
}

export function citation(ctx, id, page, publicOrigin) {
  const origin = publicOrigin || ctx.get('webServer')?.getOrigin?.()
  if (!origin) return
  const url = new URL(origin)
  requireValue(['https:', 'http:'].includes(url.protocol) && !url.username && !url.password, 503, '知识库预览地址无效')
  return new URL(previewPath(id, page), url.origin).href
}

// Authorize before converter admission, on its bounded source read and again
// before returning even a cached PDF.
export async function preview(ctx, service, actor, id, check, signal) {
  const doc = service.document(actor, id), kind = extension(doc.name)
  const current = () => {
    check()
    signal.throwIfAborted()
    const fresh = service.document(actor, id)
    requireValue(fresh.digest === doc.digest && fresh.visibility === doc.visibility, 409, '文档已更新，请重新打开')
  }
  if (kind === 'docx') {
    const converter = ctx.get('enterpriseOfficePreviewEngine')
    if (converter) {
      const result = await converter.convert({
        extension: kind, priority: 'foreground',
        source: {
          key: JSON.stringify(['ui-rag', actor.id, actor.session, doc.libraryId, id]),
          version: doc.digest, bytes: doc.size,
          async read(upstream, maxBytes) {
            requireValue(doc.size <= maxBytes, 413, '文档超过预览大小限制')
            const source = await service.original(actor, id, current, upstream)
            return { bytes: source.bytes, version: source.doc.digest }
          },
        },
      }, signal).catch(error => {
        current()
        if (error?.name !== 'OfficeKitError' || !['unavailable', 'busy', 'timeout', 'failed'].includes(error.code)) throw error
      })
      current()
      if (result) return { bytes: result.pdf, name: doc.name.replace(/\.docx$/i, '.pdf'), type: types.pdf }
    }
    const { bytes } = await service.original(actor, id, current, signal)
    const sections = await service.parse(doc.name, bytes, signal, { strategy: 'structure', size: 1500, overlap: 0 })
    current()
    return { bytes: Buffer.from(sections.map(part => part.text).join('\n\n')), name: doc.name + '.txt', type: types.txt }
  }
  const original = await service.original(actor, id, current, signal)
  return { bytes: original.bytes, name: original.doc.name, type: types[kind] }
}
