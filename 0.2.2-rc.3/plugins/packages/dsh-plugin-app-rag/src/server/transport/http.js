import { submit, requestFields, settingFields, settingsData } from './audit.js'
import { access } from '../authorization/access.js'
import { accountFiles } from '../documents/account-files.js'
import { resolveFiles } from '../documents/session-files.js'
import { characters, observe } from './events.js'
import { webPreviewUrl } from '../preview/links.js'
import { posix } from 'node:path'
import { importSource } from '../imports/queue.js'
import { renderDocument } from '../documents/parser.js'
import { readerPreference, serveReader } from '../preview/assets.js'
import { extension, fileName, generationOf, MAX_BYTES, newId, RagError, requireValue, string, types } from '../contracts/state.js'
import { documentFormats, MiB } from '../imports/formats.js'

const base = '/api/ui-rag'
const auditSettings = new Map([
  ['model', '向量模型'], ['rerank', '重排模型'], ['store', '向量存储'], ['cleaning', '清洗'],
  ['chunking', '文档分块'], ['retrieval', '检索'], ['prompt', '知识库提示词'],
])
const resourceId = value => typeof value === 'string' && /^[a-f0-9-]{36}$/.test(value) ? value : undefined
export { account } from '../authorization/access.js'
async function body(req, limit, signal) {
  requireValue(!(Number(req.headers['content-length']) > limit), 413, '文件或请求过大')
  let size = 0
  const chunks = []
  for await (const part of req.iterator({ destroyOnReturn: false })) {
    signal.throwIfAborted()
    size += part.length
    requireValue(size <= limit, 413, '文件或请求过大')
    chunks.push(part)
  }
  return Buffer.concat(chunks)
}
async function json(req, signal) {
  requireValue(req.headers['content-type']?.split(';')[0] === 'application/json', 415, '需要 JSON 请求')
  let data
  try {
    data = JSON.parse((await body(req, 32768, signal)).toString('utf8'))
  } catch (e) {
    if (e instanceof RagError) throw e
    throw new RagError(400, '请求格式错误')
  }
  requireValue(data && typeof data === 'object' && !Array.isArray(data), 400, '请求格式错误')
  return data
}
async function fromWorkspace(ctx, user, input, signal, { limit = MAX_BYTES, document = true } = {}) {
  const path = string(input.path, 1000, '工作区相对路径'),
    name = document ? fileName(posix.basename(path)) : importSource(posix.basename(path)).name
  requireValue(
    !posix.isAbsolute(path) && !/[\\\0]/.test(path) && path.split('/').every((p) => p && !p.startsWith('.')),
    400,
    '请输入工作区内的相对文件路径',
  )
  return accountFiles(ctx).withFiles(user.id, signal, async ({ fs, workspace, signal: active }) => {
    const root = await fs.resolve(workspace, { signal: active })
    const target = await fs.resolve(posix.join(workspace, path), { signal: active })
    requireValue(
      fs.contains(root, target) && fs.processPath(target) === posix.join(workspace, path),
      403,
      '文件不在当前工作区',
    )
    const before = await fs.stat(target, active)
    requireValue(before?.type === 'file', 404, '工作区文件不存在')
    requireValue(!(before.size > limit), 413, `文件大小超过 ${limit / MiB} MiB`)
    const bytes = Buffer.from(await fs.readBytes(target, active, limit))
    requireValue((await fs.stat(target, active))?.version === before.version, 409, '源文件已变更，请重试')
    return { name, bytes }
  })
}
function send(res, status, value) {
  if (res.destroyed || res.writableEnded) return
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  res.end(JSON.stringify(value))
}

function sendOriginal(res, { doc, bytes }, disposition) {
  res.writeHead(200, {
    'Content-Type': types[extension(doc.name)], 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Content-Disposition': disposition + "; filename*=UTF-8''" +
      encodeURIComponent(doc.name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16)),
    'Content-Length': bytes.length,
  })
  res.end(bytes)
}

// Only the content request reads the document. The reader shell, revision
// checks, assets and downloads are separate routes. PDF paging happens locally.
function servePreview(res, service, { actor, check, signal }, resolveDocument, event) {
  let renderedDoc
  return observe(service, 'read', 'preview', signal, async metrics => {
    metrics.stage = 'authorize'
    const doc = resolveDocument()
    event.targetId = doc.id
    event.responseData = { id: doc.id, libraryId: doc.libraryId, name: doc.name, revision: doc.digest, size: doc.size }
    metrics.libraryId = doc.libraryId
    metrics.documentId = doc.id
    metrics.stage = 'read'
    const format = documentFormats[extension(doc.name)]?.preview
    if (format === 'body') {
      const text = await service.previewText(actor, doc, check, signal)
      metrics.characters = characters(text)
      event.responseData.text = text
      return send(res, 200, { text })
    }
    const source = await service.original(actor, doc.id, check, signal)
    if (format === 'markup' || format === 'pdf') renderedDoc = source.doc
    if (format === 'markup') {
      const markup = await renderDocument(doc.name, source.bytes, signal)
      check()
      const fresh = service.document(actor, doc.id)
      requireValue(fresh.digest === source.doc.digest && fresh.visibility === source.doc.visibility, 409, '文档已变更')
      return send(res, 200, { markup })
    }
    if (format === 'text') {
      event.responseData.text = new TextDecoder().decode(source.bytes)
      metrics.characters = characters(event.responseData.text)
    }
    sendOriginal(res, source, 'inline')
  }, async event => {
    // The viewer receives the complete document. For HTML/PDF count the indexed
    // text of this revision, never markup or binary bytes. No extra parsing.
    event.hasMore = false
    if (renderedDoc) event.characters = await service.parsedCharacters(renderedDoc)
  })
}

function permissionsFor(route, post, rebuild) {
  // The settings slot belongs to the evaluation page. Document links are also
  // opened from chat and reports, where every resource is checked by owner.
  if (rebuild || route.startsWith('/settings')) return ['rag-evaluation.view', 'rag-evaluation.settings']
  if (route === '/documents/resolve' || (!post && /^\/(?:reader-|files|preview)/.test(route))) return []
  return ['rag.library']
}

export function createHandler(ctx, service, imports) {
  return async (req, res, peer) => {
    const closed = new AbortController(),
      disconnect = () => {
        if (!res.writableEnded) closed.abort()
      }
    res.once('close', disconnect)
    let event
    try {
      const url = new URL(req.url, 'http://localhost'),
        route = url.pathname.slice(base.length)
      const post = req.method === 'POST'
      requireValue(post || req.method === 'GET', 405, '请求方法无效')
      if (post) {
        const origin = req.headers.origin
        let host = ''
        try {
          host = new URL(origin).host
        } catch {}
        requireValue(
          host &&
            host === req.headers.host &&
            ['same-origin', 'none', undefined].includes(req.headers['sec-fetch-site']),
          403,
          '请求来源无效',
        )
      }
      const rebuild = post && /^\/libraries\/([a-f0-9-]{36})\/rebuild$/.exec(route)
      const session = access(ctx, service, peer, 'system.self.access', closed.signal)
      const { actor, signal } = session
      const audit = (action, targetType, targetId) => {
        event = { req, res, action: 'rag.' + action, actorId: actor.id, actorName: actor.name, targetType, targetId,
          requestData: { action, targetId } }
        submit(ctx, event)
      }
      if (!post && route === '/settings') audit('settings.read', '知识库设置')
      if (rebuild) audit('library.rebuild', '知识库', rebuild[1])
      if (post && ['/imports', '/upload', '/imports/workspace', '/workspace'].includes(route))
        audit('import.create', '导入任务')
      const required = permissionsFor(route, post, rebuild)
      const checkAccount = session.check
      const check = () => {
        checkAccount()
        const can = key => ctx.get('access.authorize')?.can(peer, key) === true
        requireValue(required.every(can), 403, '无权执行此操作')
      }
      check()
      let output, status = 200
      if (!post && route === '/libraries') output = { user: actor.name, libraries: service.list(actor) }
      else if (!post && route === '/imports') output = imports.list(actor, url.searchParams.get('library'), url.searchParams.get('after'))
      else if (!post && route === '/documents')
        output = await service.documentPage(actor, url.searchParams.get('library'),
          url.searchParams.get('page'), url.searchParams.get('pageSize'))
      else if (!post && route === '/settings') output = await service.settings()
      else if (!post && route === '/reader-theme') output = { preference: readerPreference(ctx) }
      else if (!post && route.startsWith('/reader-assets/')) {
        requireValue(await serveReader(res, route.slice('/reader-assets/'.length)), 404, '资源不存在')
        return
      } else if (!post && /^\/(?:files|preview|reader-content|reader-info)(?:\/[a-f0-9-]{36})?$/.test(route)) {
        const [, action, legacyId] = route.split('/')
        const resolveDocument = () => legacyId
          ? service.document(actor, legacyId)
          : service.documentByPath(actor, url.searchParams.get('path'))
        if (action === 'preview') {
          if (!legacyId) resolveDocument()
          await serveReader(res, 'reader.html', readerPreference(ctx))
          return
        }
        if (action === 'reader-content') {
          audit('document.preview', '文档', legacyId)
          await servePreview(res, service, { ...session, check }, resolveDocument, event)
          return
        }
        if (action === 'files') audit('document.download', '文档', legacyId)
        const doc = resolveDocument()
        if (event) event.targetId = doc.id
        if (action === 'reader-info') {
          const kind = extension(doc.name)
          const revision = documentFormats[kind]?.preview === 'body' ? doc.digest + '/' + generationOf(doc) : doc.digest
          send(res, 200, { name: doc.name, kind, revision })
          return
        }
        const source = await service.original(actor, doc.id, check, signal)
        event.responseData = { id: doc.id, libraryId: doc.libraryId, name: doc.name, revision: doc.digest, size: source.bytes.length }
        sendOriginal(res, source, 'attachment')
        return
      } else if (post && (route === '/imports' || route === '/upload')) {
        const legacy = route === '/upload'
        const input = legacy
          ? { id: newId(), libraryId: url.searchParams.get('library'), name: fileName(url.searchParams.get('name')),
              visibility: url.searchParams.get('visibility') }
          : Object.fromEntries(url.searchParams)
        event.requestData = { ...requestFields(input), origin: 'local' }
        requireValue(req.headers['content-type'] === 'application/octet-stream', 415, '需要文件内容')
        const stop = () => { if (!req.complete) req.destroy() }
        let receiving
        try {
          output = await imports.submit(
            actor,
            { ...input, origin: 'local' },
            (limit, active) => {
              requireValue(!(Number(req.headers['content-length']) > limit), 413, `文件大小超过 ${limit / MiB} MiB`)
              active.throwIfAborted()
              receiving = active
              receiving.addEventListener('abort', stop, { once: true })
              return req.iterator({ destroyOnReturn: false })
            },
            check,
            signal,
          )
          if (legacy) output = { id: output.documentId }
          else status = 202
        } finally {
          receiving?.removeEventListener('abort', stop)
        }
        if (!req.complete) res.setHeader('Connection', 'close')
      } else if (post) {
        const input = await json(req, signal)
        if (route === '/libraries' && ['create', 'edit', 'delete', 'toggle'].includes(input.action))
          audit('library.' + input.action, '知识库', input.action === 'create' ? undefined : resourceId(input.id))
        if (route === '/documents' && ['delete', 'retry', 'visibility'].includes(input.action))
          audit('document.' + input.action, '文档', resourceId(input.id))
        if (route === '/imports/actions' && ['remove', 'retry', 'up', 'down'].includes(input.action))
          audit('import.' + input.action, '导入任务', resourceId(input.id))
        if (event && !rebuild) event.requestData = { ...requestFields(input), ...(route.endsWith('workspace') && { origin: 'workspace' }) }
        if (route === '/settings' && auditSettings.has(input.tab)) {
          const type = input.tab === 'model' && ['retry', 'cancel'].includes(input.action) ? input.action : 'edit'
          audit(input.test === true ? 'settings.test' : 'settings.' + type, '知识库设置', auditSettings.get(input.tab))
          event.requestData = { ...requestFields(input), tab: input.tab, input: settingFields(input.input),
            test: input.test === true, confirmGlobal: input.confirmGlobal === true,
            ...(input.tab === 'cleaning' && typeof input.sample === 'string' && { sample: input.sample }) }
          event.details = { taskId: resourceId(input.jobId) }
        }
        check()
        const librarySearch = /^\/libraries\/([a-f0-9-]{36})\/search$/.exec(route)
        if (librarySearch || route === '/search') {
          audit('search', '知识库', librarySearch?.[1] ?? resourceId(input.libraryId))
          event.requestData = { query: typeof input.query === 'string' ? input.query : undefined,
            libraryId: event.targetId, libraryIds: Array.isArray(input.libraryIds) ? input.libraryIds.filter(resourceId) : undefined }
        }
        if (route === '/libraries') {
          output = await service.libraryAction(actor, input.action, input, check, event)
          if (input.action === 'delete' && output.deleting) status = 202
        } else if (rebuild) output = await service.rebuildLibrary(actor, rebuild[1], check)
        else if (librarySearch)
          output = await service.search(actor, { query: input.query }, check, signal, librarySearch[1], false, { source: 'web' })
        else if (route === '/documents/resolve') output = resolveFiles(service, actor, input)
        else if (route === '/documents')
          output = await service.docAction(actor, input.action, input, check, signal, event)
        else if (route === '/imports/actions') output = await imports.action(actor, input, check)
        else if (route === '/imports/workspace' || route === '/workspace') {
          const legacy = route === '/workspace'
          const path = string(input.path, 1000, '工作区相对路径')
          const name = legacy ? fileName(posix.basename(path)) : posix.basename(path)
          output = await imports.submit(
            actor,
            { ...input, id: legacy ? newId() : input.id, name, origin: 'workspace' },
            async (limit, active) => [(await fromWorkspace(ctx, actor, { path }, active, { limit, document: legacy })).bytes],
            check,
            signal,
          )
          if (legacy) output = { id: output.documentId }
          else status = 202
        } else if (route === '/search') output = await service.search(actor, input, check, signal, undefined, false, { source: 'web' })
        else if (route === '/settings')
          output = await service.settings(input.tab, input, input.test === true, check, signal, event)
        else throw new RagError(404, '接口不存在')
      } else throw new RagError(404, '接口不存在')
      if (event && resourceId(output?.id)) event.targetId = output.id
      if (output?.results) {
        output.results = output.results.map(({ path, ...hit }) => ({ ...hit, url: webPreviewUrl(hit.id, hit.page) }))
      }
      check()
      if (event) {
        event.responseData = route === '/settings' && output?.revision ? settingsData(output) : output
        if (event.action.startsWith('rag.import.')) event.details = { taskId: resourceId(event.requestData.id) || event.targetId }
        if (output?.modelSwitch) event.details = { taskId: output.modelSwitch.id }
      }
      send(res, status, output)
    } catch (e) {
      if (!req.complete && !res.headersSent) res.setHeader('Connection', 'close')
      const error = e instanceof RagError ? e.message : '服务暂不可用，请稍后重试'
      if (event) {
        event.error = error
        event.responseData = { error }
      }
      send(res, e instanceof RagError ? e.status : 503, { error })
    } finally {
      res.off('close', disconnect)
    }
  }
}
