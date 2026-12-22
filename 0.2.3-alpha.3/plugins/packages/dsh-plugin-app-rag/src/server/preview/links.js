import { requireValue } from '../contracts/state.js'

export function documentLink(path, action = 'preview', page) {
  const link = '/api/ui-rag/' + action + '?path=' + encodeURIComponent(path)
  return Number.isSafeInteger(page) && page > 0 ? link + '#page=' + page : link
}

export function webPreviewUrl(id, page) {
  const url = '/api/ui-rag/preview/' + encodeURIComponent(id)
  return Number.isSafeInteger(page) && page > 0 ? url + '#page=' + page : url
}

export function citation(ctx, path, page, publicOrigin) {
  const origin = publicOrigin || ctx.get('webServer')?.getOrigin?.()
  if (!origin) return
  const url = new URL(origin)
  requireValue(['https:', 'http:'].includes(url.protocol) && !url.username && !url.password, 503, '知识库预览地址无效')
  return new URL(documentLink(path, 'preview', page), url.origin).href
}
