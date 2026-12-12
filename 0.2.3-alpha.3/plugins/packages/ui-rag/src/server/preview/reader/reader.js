import { searchPattern, highlightArticle, paintMatches } from './search.js'

const el = selector => document.querySelector(selector)
const base = '/api/ui-rag/'
const suffix = location.search || '/' + location.pathname.split('/').pop()
const assets = base + 'reader-assets/'
const root = document.documentElement
if (window.frameElement) {
  const host = window.frameElement.ownerDocument
  function syncTheme() {
    root.dataset.theme = host.body.hasAttribute('data-ds-dark-theme') ? 'dark' : 'light'
    const style = host.defaultView.getComputedStyle(window.frameElement)
    for (const [property, token] of Object.entries({
      '--paper':'--dsw-alias-bg-base', '--ink':'--dsw-alias-label-primary', '--line':'--dsw-alias-border-l3',
      '--primary':'--dsw-alias-button-primary-fill', '--on-primary':'--dsw-alias-label-primary-foreground',
    })) root.style.setProperty(property, style.getPropertyValue(token).trim())
  }
  syncTheme()
  const observer = new MutationObserver(syncTheme)
  for (const target of [host.body, host.documentElement]) observer.observe(target, {attributes:true})
  window.addEventListener('pagehide', () => observer.disconnect(), {once:true})
} else {
  async function refreshTheme() {
    if (document.hidden) return
    try { root.dataset.theme = (await (await request(base + 'reader-theme')).json()).preference }
    catch { /* Keep the palette supplied with the page. */ }
  }
  document.addEventListener('visibilitychange', refreshTheme)
  window.addEventListener('focus', refreshTheme)
}
const file = base + 'reader-content' + suffix
let pdf, task, painting, sequence = 0, revision, closed = false
const fragment = new URLSearchParams(location.hash.slice(1))
const pattern = searchPattern((fragment.get('q') || '').slice(0, 2000))
const hit = (fragment.get('hit') || '').slice(0, 160)
let page = Math.max(1, parseInt(fragment.get('page'), 10) || 1)
let locate = !!pattern
let zoom = 1
const article = el('article'), canvas = el('canvas'), status = el('[role=status]')
el('#back').onclick = () => {
  if (parent !== window) parent.postMessage('uir-close-reader', location.origin)
  else if (window.opener || history.length <= 1) { window.close(); if (!window.closed) location.assign('/') }
  else history.back()
}
async function request(path) {
  const res = await fetch(path, {cache:'no-store'})
  if (!res.ok || res.redirected) throw new Error([401,403,404].includes(res.status) || res.redirected ? '文档已删除或无权访问' : '文档预览失败')
  return res
}
function fail(error) {
  closed = true
  sequence++
  painting?.cancel()
  task?.destroy()
  article.replaceChildren()
  canvas.width = canvas.height = 0
  for (const node of [article, canvas, el('nav'), el('#download')]) node.hidden = true
  el('h1').textContent = document.title = '文档预览'
  status.textContent = ['文档已删除或无权访问','文档已更新，请重新打开'].includes(error.message) ? error.message : '文档预览失败'
  status.hidden = false
}
async function render() {
  const serial = ++sequence
  painting?.cancel()
  try {
    const sheet = await pdf.getPage(page)
    if (serial !== sequence) return
    const width = Math.max(120, el('main').clientWidth - 40)
    const size = sheet.getViewport({scale:1})
    const viewport = sheet.getViewport({scale:Math.min(width / size.width, 1.6) * zoom})
    const ratio = Math.min(devicePixelRatio || 1, 2, 4096 / Math.max(viewport.width, viewport.height))
    canvas.width = Math.max(1, Math.round(viewport.width * ratio))
    canvas.height = Math.max(1, Math.round(viewport.height * ratio))
    canvas.style.width = viewport.width + 'px'
    canvas.style.height = viewport.height + 'px'
    el('#pages').textContent = page + ' / ' + pdf.numPages
    el('#scale').textContent = Math.round(zoom * 100) + '%'
    el('#prev').disabled = page === 1
    el('#next').disabled = page === pdf.numPages
    el('#smaller').disabled = zoom <= .5
    el('#larger').disabled = zoom >= 2
    painting = sheet.render({canvas, viewport, transform:[ratio,0,0,ratio,0,0]})
    await painting.promise
    if (serial !== sequence) return
    let y = 0
    if (pattern) {
      const content = await sheet.getTextContent()
      if (serial !== sequence) return
      y = paintMatches(canvas, content.items, viewport, ratio, pattern, hit)
    }
    canvas.hidden = false
    status.hidden = true
    el('main').scrollTop = locate ? Math.max(0, y - el('main').clientHeight / 3) : 0
    locate = false
  } catch (e) { if (serial === sequence) fail(e) }
}
async function info() { return (await request(base + 'reader-info' + suffix)).json() }
async function open() {
  const doc = await info()
  revision = doc.revision
  document.title = el('h1').textContent = doc.name
  const download = el('#download')
  download.href = base + 'files' + suffix
  download.download = doc.name
  download.hidden = false
  const response = await request(file)
  if (doc.kind === 'pdf') {
    const reader = await import(assets + 'pdf.mjs')
    reader.GlobalWorkerOptions.workerSrc = assets + 'pdf.worker.mjs'
    if (closed) return
    task = reader.getDocument({data:new Uint8Array(await response.arrayBuffer()), isEvalSupported:false,
      cMapUrl:assets+'cmaps/', cMapPacked:true, standardFontDataUrl:assets+'standard_fonts/', wasmUrl:assets+'wasm/'})
    pdf = await task.promise
    if (closed) return
    page = Math.min(page, pdf.numPages)
    el('nav').hidden = false
    el('#prev').onclick = () => { if (page > 1) { page--; render() } }
    el('#next').onclick = () => { if (page < pdf.numPages) { page++; render() } }
    el('#smaller').onclick = () => { zoom = Math.max(.5, zoom-.25); render() }
    el('#larger').onclick = () => { zoom = Math.min(2, zoom+.25); render() }
    await render()
  } else {
    if (doc.kind === 'txt') { const text = await response.text(); if (closed) return; article.textContent = text; article.classList.add('plain') }
    else { const data = await response.json(); if (closed) return; if (typeof data.text === 'string') {
      article.textContent = data.text
      article.classList.add('plain')
    } else article.innerHTML = data.markup }
    article.hidden = false
    status.hidden = true
    if (pattern) highlightArticle(article, pattern, hit)
  }
}
let checking = false
async function check() {
  if (!revision || closed || checking || document.hidden) return
  checking = true
  try { if ((await info()).revision !== revision) throw new Error('文档已更新，请重新打开') }
  catch (e) { fail(e) }
  finally { checking = false }
}
document.addEventListener('visibilitychange',check)
window.addEventListener('focus',check)
setInterval(check, 15000)
open().catch(fail)
