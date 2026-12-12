import { webPreviewUrl } from './preview/links.js'
import { posix } from 'node:path'
import { importSource } from './imports/queue.js'
import { renderDocument } from './documents/parser.js'
import { readerPreference, serveReader } from './preview/assets.js'
import { extension, fileName, MAX_BYTES, newId, RagError, requireValue, string, types } from './state.js'
import { documentFormats, MiB } from './imports/formats.js'

const base = '/api/ui-rag'
export function account(ctx, peer, permission = 'system.self.access') {
  requireValue(peer && !peer.signal.aborted && peer.principal?.kind === 'dshAccount', 401, '请登录')
  const identity = ctx.get('userAuth')?.identityOf(peer)
  requireValue(identity, 401, '登录已失效')
  requireValue(
    identity.authorization.capabilities.includes(permission) &&
      (permission === 'system.self.access' || identity.authorization.role === 'admin'),
    403,
    '当前账号没有操作权限',
  )
  return {
    id: identity.user.id,
    name: identity.user.displayName || identity.user.username || identity.user.id,
    session: identity.session.id,
    version: identity.authorization.version,
  }
}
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
  const service = ctx.get('platform.workspaceExecution.v1')
  requireValue(service?.version === 1, 503, '工作区文件服务尚未就绪')
  const scope = await service.openScope(user.id, signal)
  try {
    const fs = scope.context.get('fs'),
      root = await fs.resolve(scope.workspace, { signal })
    const target = await fs.resolve(path, { cwd: scope.workspace, signal })
    requireValue(
      fs.contains(root, target) && fs.processPath(target) === posix.join(scope.workspace, path),
      403,
      '文件不在当前工作区',
    )
    const before = await fs.stat(target, signal)
    requireValue(before?.type === 'file', 404, '工作区文件不存在')
    requireValue(!(before.size > limit), 413, `文件大小超过 ${limit / MiB} MiB`)
    const bytes = Buffer.from(await fs.readBytes(target, signal, limit))
    requireValue((await fs.stat(target, signal))?.version === before.version, 409, '源文件已变更，请重试')
    return { name, bytes }
  } finally {
    await scope.dispose()
  }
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
export function createHandler(ctx, service, imports) {
  return async (req, res) => {
    const closed = new AbortController(),
      disconnect = () => {
        if (!res.writableEnded) closed.abort()
      }
    res.once('close', disconnect)
    try {
      // RC WebServer passes only req/res. Connection supplies the authenticated peer and its revocation signal.
      const admission = ctx.connection.admit(req)
      if ('rejection' in admission) {
        throw new RagError(admission.rejection, admission.rejection === 401 ? '请登录' : '当前请求无权访问')
      }
      const { peer } = admission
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
      const permission = rebuild
        ? 'platform.settings.write'
        : route.startsWith('/settings')
          ? 'platform.settings.' + (post ? 'write' : 'read')
          : 'system.self.access'
      const actor = account(ctx, peer, permission)
      const signal = AbortSignal.any([
        service.signal,
        peer.signal,
        closed.signal,
        AbortSignal.timeout(120000),
      ])
      const check = () => {
        signal.throwIfAborted()
        const current = account(ctx, peer, permission)
        requireValue(
          current.id === actor.id && current.session === actor.session && current.version === actor.version,
          403,
          '账号权限已变更',
        )
      }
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
        const id = legacyId || service.documentByPath(actor, url.searchParams.get('path')).id
        if (action === 'preview') {
          await serveReader(res, 'reader.html', readerPreference(ctx))
          return
        }
        const doc = service.document(actor, id)
        const kind = extension(doc.name)
        if (action === 'reader-info') {
          send(res, 200, { name: doc.name, kind, revision: doc.digest })
          return
        }
        if (action === 'reader-content' && documentFormats[kind]?.preview === 'body') {
          const text = await service.previewText(actor, doc, check, signal)
          send(res, 200, { text })
          return
        }
        const source = await service.original(actor, id, check, signal)
        if (action === 'reader-content' && documentFormats[kind]?.preview === 'markup') {
          const markup = await renderDocument(doc.name, source.bytes, signal)
          check()
          const fresh = service.document(actor, id)
          requireValue(fresh.digest === source.doc.digest && fresh.visibility === source.doc.visibility, 409, '文档已变更')
          send(res, 200, { markup })
          return
        }
        res.writeHead(200, {
          'Content-Type': types[kind], 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; sandbox",
          'Content-Disposition': (action === 'files' ? 'attachment' : 'inline') + "; filename*=UTF-8''" +
            encodeURIComponent(doc.name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16)),
          'Content-Length': source.bytes.length,
        })
        res.end(source.bytes)
        return
      } else if (post && (route === '/imports' || route === '/upload')) {
        const legacy = route === '/upload'
        const input = legacy
          ? { id: newId(), libraryId: url.searchParams.get('library'), name: fileName(url.searchParams.get('name')),
              visibility: url.searchParams.get('visibility') }
          : Object.fromEntries(url.searchParams)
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
        check()
        const librarySearch = /^\/libraries\/([a-f0-9-]{36})\/search$/.exec(route)
        if (route === '/libraries') {
          output = await service.libraryAction(actor, input.action, input, check)
          if (input.action === 'delete' && output.deleting) status = 202
        } else if (rebuild) output = await service.rebuildLibrary(actor, rebuild[1], check)
        else if (librarySearch)
          output = await service.search(actor, { query: input.query }, check, signal, librarySearch[1])
        else if (route === '/documents')
          output = await service.docAction(actor, input.action, input, check, signal)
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
        } else if (route === '/search') output = await service.search(actor, input, check, signal)
        else if (route === '/settings')
          output = await service.settings(input.tab, input, input.test === true, check, signal)
        else throw new RagError(404, '接口不存在')
      } else throw new RagError(404, '接口不存在')
      if (output?.results) {
        output.results = output.results.map(({ path, ...hit }) => ({ ...hit, url: webPreviewUrl(hit.id, hit.page) }))
      }
      check()
      send(res, status, output)
    } catch (e) {
      if (!req.complete && !res.headersSent) res.setHeader('Connection', 'close')
      send(res, e instanceof RagError ? e.status : 503, {
        error: e instanceof RagError ? e.message : '服务暂不可用，请稍后重试',
      })
    } finally {
      res.off('close', disconnect)
    }
  }
}
