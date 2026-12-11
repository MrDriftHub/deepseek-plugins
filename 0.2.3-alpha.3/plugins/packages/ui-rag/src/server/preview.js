import { requireValue } from './state.js'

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
