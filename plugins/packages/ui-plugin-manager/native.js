import { randomUUID } from 'node:crypto'
import { evaluatePluginCompatibility, readProfileVersionExemptions } from '@deepseek-ai/dsh-app-boot'
import { TYPERT } from '@deepseek-ai/dsh-plugin-manager/typert'
import z from '@deepseek-ai/schemastery'
import { ArchiveError, installArchive, maxArchiveBytes, stageArchive } from './archive.js'

export const name = 'platform-native-plugin-manager'
export const inject = ['pluginManager', 'profileContext', 'webServer', 'connection', 'userAuth']
export const Config = z.object({ publicOrigin: z.string().required() })

const route = '/system/api/plugin-manager'
const archiveRoute = '/system/api/plugins'
const eventsRoute = route + '/events'
const heartbeatMs = 20_000
const maxEventBacklog = 128 * 1024
const uploadBodyLimit = Math.ceil(maxArchiveBytes / 3) * 4 + 1024
const protectedBundles = new Set(['dsh-plugin-ui-plugin-manager', 'dsh-plugin-user-auth'])
const reads = new Set(['listBundles', 'listPlugins', 'registries', 'inspect', 'readBundleDetail', 'listVersions'])
const changes = new Set(['installBundle', 'updateBundle', 'removeBundle', 'setBundleEnabled', 'setPluginEnabled'])
const controls = new Set(['waitForInstall', 'cancelInstall'])
const descriptors = new Map(TYPERT.invocations.map(descriptor => [descriptor.method, descriptor]))

class HttpError extends Error {
  constructor(status, message, code) {
    super(message)
    this.status = status
    this.code = code
  }
}

function object(value) { return value !== null && typeof value === 'object' && !Array.isArray(value) }

function checkOrigin(request, origin) {
  const { host, origin: originHeaders, 'sec-fetch-site': site } = request.headersDistinct
  if (host?.length !== 1 || host[0] !== origin.host || (site && (site.length !== 1 || !['none', 'same-origin'].includes(site[0])))
    || (originHeaders !== undefined && (originHeaders.length !== 1 || originHeaders[0] !== origin.origin))
    || (request.method === 'POST' && originHeaders === undefined)) throw new HttpError(403, '请求来源无效。')
}

function reply(request, response, status, value) {
  if (response.destroyed) return
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store',
    ...(!request.complete ? { connection: 'close' } : {}),
  })
  response.end(JSON.stringify(value))
}

async function readBody(request, max, signal) {
  if (!/^application\/json(?:\s*;.*)?$/iu.test(request.headers['content-type'] ?? '')) throw new HttpError(415, '请求格式无效。')
  if (Number(request.headers['content-length']) > max) throw new HttpError(413, '构建包超过上传上限。')
  const chunks = []
  let size = 0
  const abort = () => request.destroy()
  signal.addEventListener('abort', abort, { once: true })
  try {
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
      size += chunk.length
      if (size > max) throw new HttpError(413, '构建包超过上传上限。')
      chunks.push(chunk)
    }
    signal.throwIfAborted()
    try {
      const value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      if (object(value)) return value
    } catch { /* Return a stable input error. */ }
    throw new HttpError(400, '请求格式无效。')
  } finally { signal.removeEventListener('abort', abort) }
}

function rpcArguments(method, body, signal) {
  const descriptor = descriptors.get(method)
  if (descriptor === undefined || body.type !== 'client-request' || body.method !== 'pluginManager/' + method
    || typeof body.rpcId !== 'string' || !body.rpcId || body.rpcId.length > 256 || !object(body.payload)) {
    throw new HttpError(400, '插件管理请求无效。')
  }
  let args = body.payload.args ?? {}
  if (!object(args)) throw new HttpError(400, '插件管理参数无效。')
  if (method === 'setPluginEnabled' && Object.hasOwn(args, 'entryId') && !Object.hasOwn(args, 'id')) {
    const { entryId, ...rest } = args
    args = { ...rest, id: entryId }
  }
  if (Object.keys(args).some(key => !descriptor.parameters.some(parameter => parameter.wire === key))) {
    throw new HttpError(400, '插件管理参数无效。')
  }
  const values = descriptor.parameters.map(parameter => {
    const codec = parameter.strictCodec ?? parameter.codec
    const result = codec.create().safeParse(args[parameter.wire])
    if (!result.success) throw new HttpError(400, '插件管理参数无效。')
    return result.data
  })
  if (descriptor.cancellation !== undefined) values.push(signal)
  return values
}

function uploadBytes(body) {
  if (body.action !== 'upload' || typeof body.archive !== 'string'
    || Object.keys(body).some(key => key !== 'action' && key !== 'archive')) throw new HttpError(400, '构建包请求无效。')
  const bytes = Buffer.from(body.archive, 'base64')
  if (bytes.byteLength > maxArchiveBytes) throw new HttpError(413, '构建包超过上传上限。')
  if (!bytes.byteLength || bytes.toString('base64') !== body.archive) throw new HttpError(400, '构建包格式无效。')
  return bytes
}

function authorize(auth, peer, write, expected) {
  const identity = String(peer.principal.kind) === 'dshAccount' && !peer.signal.aborted ? auth?.identityOf(peer) : undefined
  const capability = write ? 'platform.settings.write' : 'platform.settings.read'
  const permitted = identity && auth.authorizeSession(identity.session.id, capability)
  if (!permitted || permitted.authorization.role !== 'admin'
    || (expected !== undefined && permitted.session.id !== expected)) throw new HttpError(403, '仅管理员可以管理全局插件。')
  return permitted.session.id
}

function showManagementProtection(method, value) {
  if (method === 'listBundles') return value.map(row => {
    if (!protectedBundles.has(row.name)) return row
    const { update, ...bundle } = row
    return { ...bundle, removable: false, readOnlyReason: 'management-required' }
  })
  if (method === 'listPlugins') return value.map(row => {
    if (!protectedEntry(row.moduleName)) return row
    const { patchId, ...entry } = row
    return { ...entry, readOnlyReason: 'management-required' }
  })
  return value
}

function protectedEntry(moduleName) {
  return protectedBundles.has(moduleName.split('/', 1)[0])
}

function removalAudit(logger, rpcId, target) {
  // The browser sends an operation UUID. Do not log arbitrary request bodies or diagnostics.
  const requestId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(rpcId) ? rpcId : randomUUID()
  const packageName = target.length <= 214 && /^(?:@[\w.-]+\/)?[\w.-]+$/u.test(target) ? target : '[invalid package name]'
  return outcome => logger?.info('plugin-manager/remove %s', JSON.stringify({ requestId, packageName, outcome }))
}

function redactLogText(text) {
  return text.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s<>"'`\u001b]+/giu, url =>
    url.split(/[?#]/u, 1)[0].replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/]+@/iu, '$1'))
    .replace(/(\b[\w.-]*(?:password|passwd|token|secret|_auth|api[-_]?key)[\w.-]*["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/giu, '$1[redacted]')
    .replace(/(\b(?:Bearer|Basic)\s+)[\w.~+/=-]+/giu, '$1[redacted]')
}

class CentralChanges {
  tail = Promise.resolve()
  lifetime = new AbortController()
  jobs = new Map()
  subscribers = new Set()
  transactionActive = false
  inventoryChanged = false

  run(task) {
    const signal = this.lifetime.signal
    signal.throwIfAborted()
    const waiting = Promise.withResolvers()
    const rejectWaiting = () => waiting.reject(signal.reason)
    signal.addEventListener('abort', rejectWaiting, { once: true })
    const work = this.tail.then(async () => {
      signal.removeEventListener('abort', rejectWaiting)
      signal.throwIfAborted()
      this.transactionActive = true
      try { return await task() }
      finally {
        this.transactionActive = false
        if (this.inventoryChanged) {
          this.inventoryChanged = false
          this.changed()
        }
      }
    })
    this.tail = work.then(() => {}, () => {})
    return Promise.race([work, waiting.promise])
  }

  close() {
    // A dispatched operation may be waiting for HMR to dispose this bridge.
    // Close the browser events and reject waiting work without blocking HMR.
    this.lifetime.abort()
  }

  changed() {
    if (this.transactionActive) this.inventoryChanged = true
    else for (const send of this.subscribers) send('changed', {})
  }

  progress(event, value) {
    const job = this.jobs.get(value.requestId)
    if (!job?.started) return
    const data = event === 'install-log'
      ? { ...value, argv: value.argv.map(redactLogText), text: redactLogText(value.text) }
      : value
    for (const send of this.subscribers) send(event, data, job.session)
  }

  watch(response, signal, session, permit) {
    if (signal.aborted) throw new HttpError(403, '仅管理员可以管理全局插件。')
    response.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no',
    })
    const close = () => {
      clearInterval(heartbeat)
      this.subscribers.delete(send)
      signal.removeEventListener('abort', close)
      response.off('close', close)
      if (!response.destroyed && !response.writableEnded) response.end()
    }
    const send = (event, value, owner) => {
      if (owner !== undefined && owner !== session) return
      try {
        permit(owner !== undefined)
        const frame = event === undefined ? ': keepalive\n\n' : `event: ${event}\ndata: ${JSON.stringify(value)}\n\n`
        // A slow client reconnects rather than accumulating unbounded install output.
        if (response.writableLength > maxEventBacklog) response.destroy()
        else response.write(frame)
      } catch { close() }
    }
    const heartbeat = setInterval(send, heartbeatMs)
    heartbeat.unref()
    this.subscribers.add(send)
    signal.addEventListener('abort', close, { once: true })
    response.once('close', close)
    send()
  }

  control(manager, method, requestId, session) {
    const job = this.jobs.get(requestId)
    if (job === undefined || job.session !== session) return method === 'waitForInstall' ? null : { status: 'not-running' }
    if (method === 'waitForInstall') return job.result.then(result => result?.result ?? result)
    if (job.started) return manager.cancelInstall(requestId)
    job.cancelled = true
    return { status: 'cancelled' }
  }

  change(manager, method, args, permit, session, peer) {
    const optionsIndex = method === 'installBundle' ? 1 : method === 'updateBundle' ? 2 : undefined
    const requestId = optionsIndex === undefined ? undefined : args[optionsIndex]?.requestId ?? randomUUID()
    if (requestId !== undefined && this.jobs.has(requestId)) throw new HttpError(400, '此安装任务已在运行。')
    const job = { session, cancelled: false, started: false }
    if (optionsIndex !== undefined) args[optionsIndex] = { ...args[optionsIndex], requestId }
    const result = this.run(async () => {
      permit()
      if (job.cancelled) {
        const value = { changed: false, application: 'cancelled', stage: 'install', target: args[0] }
        return method === 'updateBundle' ? { from: '', to: args[1], step: 'install', result: value } : value
      }
      if (protectedBundles.has(args[0]) && (method === 'removeBundle' || method === 'updateBundle' || method === 'setBundleEnabled')) {
        throw new HttpError(409, '插件管理依赖此组件。', 'management-required')
      }
      if (method === 'setPluginEnabled') {
        const row = (await manager.listPlugins()).find(row => row.entryId === args[0])
        if (row !== undefined && protectedEntry(row.moduleName)) {
          throw new HttpError(409, '插件管理依赖此组件。', 'management-required')
        }
      }
      this.lifetime.signal.throwIfAborted()
      permit()
      job.started = true
      const signal = peer.signal
      const cancel = () => { if (requestId !== undefined) void manager.cancelInstall(requestId).catch(() => {}) }
      signal.addEventListener('abort', cancel, { once: true })
      try { return await manager[method](...args) }
      finally { signal.removeEventListener('abort', cancel) }
    })
    job.result = result
    if (requestId !== undefined) this.jobs.set(requestId, job)
    return result.finally(() => { if (requestId !== undefined) this.jobs.delete(requestId) })
  }
}

/** Opt-in enterprise routes over the published WebServer and central PluginManager. */
export function apply(ctx, config) {
  const origin = new URL(config.publicOrigin)
  if (!['http:', 'https:'].includes(origin.protocol) || origin.origin !== config.publicOrigin) throw new Error('Configure an exact public origin for the plugin manager.')
  const queue = new CentralChanges()
  const profile = ctx.profileContext
  ctx.effect(() => () => queue.close(), 'central plugin operations')
  ctx.on('plugin-manager/changed', () => queue.changed())
  for (const event of ['install-log', 'install-state', 'update-state']) {
    ctx.on('plugin-manager/' + event, value => queue.progress(event, value))
  }
  const handler = async (request, response) => {
    try {
      checkOrigin(request, origin)
      const url = new URL(request.url, origin)
      const events = url.pathname === eventsRoute
      if (url.origin !== origin.origin || url.search || request.method !== (events ? 'GET' : 'POST')) throw new HttpError(404, '插件管理入口不可用。')
      const archive = url.pathname === archiveRoute
      const method = url.pathname.slice(route.length + 1)
      const write = archive || changes.has(method) || controls.has(method)
      if (!events && !archive && !write && !reads.has(method)) throw new HttpError(404, '插件管理入口不可用。')
      const admission = ctx.connection.admit(request)
      if ('rejection' in admission) throw new HttpError(admission.rejection, '仅管理员可以管理全局插件。')
      const peer = admission.peer
      let auth = ctx.get('userAuth')
      const session = authorize(auth, peer, write)
      const permit = (requireWrite = write) => {
        auth = ctx.get('userAuth')
        authorize(auth, peer, requireWrite, session)
      }
      if (events) {
        queue.watch(response, AbortSignal.any([peer.signal, queue.lifetime.signal]), session, permit)
        return
      }
      const signal = AbortSignal.any([peer.signal, queue.lifetime.signal, AbortSignal.timeout(60_000)])
      const body = await readBody(request, archive ? uploadBodyLimit : 128 * 1024, signal)
      const manager = ctx.pluginManager
      permit()
      if (archive) {
        if (ctx.get('hmr') === undefined) throw new HttpError(503, '当前 Profile 的原生热更新未就绪。')
        const staged = await stageArchive(profile.dir, uploadBytes(body), signal, manifest => {
          if (protectedBundles.has(manifest.name)) throw new ArchiveError('management-required', '请通过官方 Profile 更新插件管理依赖。')
          const issue = evaluatePluginCompatibility(manifest, readProfileVersionExemptions(profile.dir))
          if (issue !== undefined && !issue.exempted) throw new ArchiveError('incompatible-version', '插件与当前 DSH 版本不兼容。')
        })
        const result = await queue.run(() => installArchive(manager, staged, permit))
        permit()
        reply(request, response, 200, { result })
        return
      }
      const args = rpcArguments(method, body, changes.has(method) ? peer.signal : signal)
      let value
      if (reads.has(method)) value = showManagementProtection(method, await manager[method](...args))
      else if (controls.has(method)) value = await queue.control(manager, method, args[0], session)
      else {
        const audit = method === 'removeBundle' ? removalAudit(ctx.logger, body.rpcId, args[0]) : undefined
        audit?.('requested')
        try {
          value = await queue.change(manager, method, args, permit, session, peer)
          if (audit !== undefined) {
            if (value?.target !== args[0] || value.stage !== 'remove') throw new HttpError(503, '卸载结果无效。', 'target-mismatch')
            audit(value.application)
          }
        } catch (error) {
          audit?.(error instanceof HttpError ? error.code ?? 'rejected' : 'failed')
          throw error
        }
      }
      // A removal may recompose the bridge. The authentication owner still
      // validates the live session before returning the dispatched result.
      if (method === 'removeBundle' && queue.lifetime.signal.aborted) authorize(auth, peer, write, session)
      else permit()
      reply(request, response, 200, { type: 'server-response', rpcId: body.rpcId, result: { ok: true, value } })
    } catch (error) {
      const status = error instanceof HttpError ? error.status : error instanceof ArchiveError ? 400 : 503
      reply(request, response, status, { error: {
        message: status === 503 ? '插件管理暂不可用，请重试。' : error.message,
        ...(error instanceof HttpError && error.code !== undefined ? { code: error.code } : {}),
      } })
    }
  }
  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: route, handler }), 'central plugin manager API')
  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: archiveRoute, handler }), 'central plugin archive API')
}
