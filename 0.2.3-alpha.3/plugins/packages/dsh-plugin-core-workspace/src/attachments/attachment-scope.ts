import { AsyncLocalStorage } from 'node:async_hooks'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { pipeline } from 'node:stream/promises'
import type { Context } from '@deepseek-ai/cordis'
import { AttachmentError, AttachmentId, type ImageAttachmentRef, type FileAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-compaction-image-offload/projection'
import type { RequestMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-tools'
import { RemoteError, remoteErrorOf, type PeerScope } from '@deepseek-ai/dsh-typert-protocol'
import { recordWorkspace } from '../account/audit.js'
import { imageKey, WorkspaceAttachments } from './workspace-attachments.js'
import { bindSessionReader, sessionReaderActive } from './session-files.js'
import { reportUploadFailure } from './upload-audit.js'
import { setChatInputs, withExecutionAttachmentPaths } from './execution-attachments.js'
import { ordinaryService } from '../session/ordinary-session.js'
import { assertAccountId } from '../account/policy.js'

export const attachmentScopeKey = 'platform.attachmentScope'
const sessionOwnershipKey = 'platform.sessionOwnership'
const uploadPath = '/api/session/uploadFileBinary'
const downloadPath = '/api/session/downloadFileBinary'

interface SessionOwnership {
  ownsSession(accountId: string, sessionId: string): boolean
  isOrdinarySession?(accountId: string, sessionId: string): boolean
  accountOfSession?(sessionId: string): string | undefined
}

interface AccountAuthority {
  identityOf(peer: PeerScope): { readonly user: { readonly id: string } } | undefined
}

type Projection = Awaited<ReturnType<WorkspaceAttachments['project']>>

function scopedAttachments(ctx: Context): WorkspaceAttachments | undefined {
  const backend = ctx.get('attachments') as WorkspaceAttachments | undefined
  return backend?.accountScopedAttachments === 1 ? backend : undefined
}

/** Server-only, short-lived account/session authorization for the attachment provider. */
export interface AttachmentScope {
  readonly accountId: string
  readonly sessionId: string
  readonly signal: AbortSignal
}

export interface AttachmentScopeService {
  current(): AttachmentScope | undefined
  withPeer<T>(peer: PeerScope, sessionId: string, signal: AbortSignal, task: () => Promise<T>): Promise<T>
}

interface ScopeLifetime {
  readonly scope: AttachmentScope
  readonly authorize: () => boolean
  readonly stop: () => void
}

function denied(): RemoteError {
  return new RemoteError('remote-access/denied', 'The attachment session is unavailable', {
    action: 'session/attachment', reason: 'session-not-owned',
  })
}

function validSession(id: string): string {
  if (!id || id.length > 256 || /[\x00-\x1f]/u.test(id)) throw denied()
  return id
}

class AttachmentScopes implements AttachmentScopeService {
  private readonly local = new AsyncLocalStorage<ScopeLifetime>()
  private readonly lifetime = new AbortController()

  constructor(private readonly ctx: Context) {
    ctx.effect(() => () => this.lifetime.abort(), 'attachment authorization')
  }

  current(): AttachmentScope | undefined {
    const active = this.local.getStore()
    if (active === undefined || active.scope.signal.aborted) return
    if (!active.authorize() || !sessionReaderActive(active.scope)) { active.stop(); return }
    return active.scope
  }

  async withPeer<T>(peer: PeerScope, id: string, signal: AbortSignal, task: () => Promise<T>): Promise<T> {
    const sessionId = validSession(id)
    const accountId = this.identity(peer)
    if (accountId === undefined || scopedAttachments(this.ctx) === undefined) throw denied()
    const grant = this.start(accountId, sessionId, AbortSignal.any([peer.signal, signal]),
      () => this.identity(peer) === accountId)
    return this.run(grant, task)
  }

  async withSession<T>(id: string, signal: AbortSignal | undefined, task: () => Promise<T>): Promise<T> {
    if (this.owners?.accountOfSession?.(id) === undefined) return this.local.exit(task)
    return this.run(this.sessionGrant(id, signal), task)
  }

  async *modelStream<T>(
    id: string, signal: AbortSignal | undefined,
    prepare: (scope: AttachmentScope) => Promise<Projection | undefined>,
    next: () => AsyncIterable<T>,
  ): AsyncIterable<T> {
    const grant = this.sessionGrant(id, signal)
    let projection: Projection | undefined
    const empty = new Map<string, string>()
    const inScope = <Value>(operation: () => Value) => this.local.run(grant,
      () => withExecutionAttachmentPaths(projection?.paths ?? empty, () => this.current() !== undefined, operation))
    let reader: AsyncIterator<T> | undefined
    try {
      projection = await this.local.run(grant, () => prepare(grant.scope))
      let started: number | undefined = performance.now()
      reader = inScope(() => next()[Symbol.asyncIterator]())
      for (;;) {
        grant.scope.signal.throwIfAborted()
        if (this.local.run(grant, () => this.current()) === undefined) throw denied()
        const item = await inScope(() => reader!.next())
        if (item.done) return
        if (this.local.run(grant, () => this.current()) === undefined) throw denied()
        if (started !== undefined) {
          recordWorkspace(this.ctx, { action: 'session.model.firstChunk', actorId: grant.scope.accountId,
            targetId: id, source: 'Tool', outcome: 'success',
            details: { operation: 'afterAttachmentPreparation', durationMs: Math.round(performance.now() - started) } })
          started = undefined
        }
        yield item.value
      }
    } finally {
      try { await inScope(() => reader?.return?.()) }
      finally { grant.stop(); await projection?.dispose() }
    }
  }

  private identity(peer: PeerScope): string | undefined {
    if (String(peer.principal.kind) !== 'dshAccount' || peer.signal.aborted) return
    return (this.ctx.get('userAuth') as AccountAuthority | undefined)?.identityOf(peer)?.user.id
  }

  private get owners(): SessionOwnership | undefined {
    const state = this.ctx.get(sessionOwnershipKey) as SessionOwnership | undefined
    return typeof state?.ownsSession === 'function' ? state : undefined
  }

  private sessionGrant(id: string, signal?: AbortSignal): ScopeLifetime {
    const session = validSession(id)
    const account = this.owners?.accountOfSession?.(session)
    if (account === undefined) throw denied()
    const parent = this.local.getStore()
    if (parent !== undefined && (parent.scope.accountId !== account || parent.scope.sessionId !== session)) throw denied()
    // An admitted Agent turn can start after the prompt HTTP scope has ended.
    return this.local.exit(() => this.start(account, session, signal, () => this.owners?.accountOfSession?.(session) === account))
  }

  private start(account: string, sessionId: string, caller: AbortSignal | undefined, identity: () => boolean): ScopeLifetime {
    const accountId = assertAccountId(account)
    const lifetime = new AbortController()
    const parent = this.local.getStore()
    if (parent !== undefined && (this.current() === undefined || parent.scope.accountId !== accountId || parent.scope.sessionId !== sessionId)) {
      throw denied()
    }
    const signals = [lifetime.signal, this.lifetime.signal]
    if (caller !== undefined) signals.push(caller)
    if (parent !== undefined) signals.push(parent.scope.signal)
    const signal = AbortSignal.any(signals)
    const authorize = () => (parent === undefined || parent.authorize()) && identity() && this.owners?.ownsSession(accountId, sessionId) === true
    signal.throwIfAborted()
    if (!authorize()) throw denied()
    return { scope: Object.freeze({ accountId, sessionId, signal }), authorize, stop: () => lifetime.abort() }
  }

  private async run<T>(grant: ScopeLifetime, task: () => Promise<T>): Promise<T> {
    try {
      return await this.local.run(grant, async () => {
        const value = await task()
        if (this.current() === undefined) throw denied()
        return value
      })
    } finally { grant.stop() }
  }
}

interface FileUploads {
  uploadStream(request: { sessionId: SessionId; data: AsyncIterable<Uint8Array>; signal: AbortSignal; name?: string }): Promise<unknown>
  uploadImageStream(request: { sessionId: SessionId; data: AsyncIterable<Uint8Array>; signal: AbortSignal; name?: string; mediaType: string }): Promise<unknown>
}

function fileRefs(messages: readonly RequestMessage[]) {
  const files = new Map<string, FileAttachmentRef>()
  for (const { content } of messages) for (const part of content) {
    if (part.type === 'file') files.set(JSON.stringify(part.attachment), part.attachment)
  }
  return [...files.values()]
}

async function prepareFilePaths(ctx: Context, scope: AttachmentScope, files: FileAttachmentRef[]): Promise<Projection | undefined> {
  if (!files.length) return
  const attachments = scopedAttachments(ctx)
  const agent = ctx.agents.get(SessionId(scope.sessionId))
  const ownership = ctx.get(sessionOwnershipKey) as SessionOwnership | undefined
  const ordinary = ownership?.isOrdinarySession?.(scope.accountId, scope.sessionId)
  const workspace = ordinary ? agent?.ctx.get('workingDirectory')?.get(agent.session) : agent?.session.header.cwd
  if (!attachments || !agent || !workspace) return
  if (ordinary && !ordinaryService(ctx)?.accepts(scope.accountId, scope.sessionId, workspace)) throw denied()
  const projection = await attachments.project(scope, files, agent)
  if (ctx.agents.get(SessionId(scope.sessionId)) !== agent) {
    await projection.dispose()
    throw denied()
  }
  if (ordinary) setChatInputs(agent, projection.paths.values())
  return projection
}

async function offloadLostImages(ctx: Context, agent: Agent, turn: number, grant: AttachmentScope): Promise<void> {
  const { signal } = grant
  const attachments = scopedAttachments(ctx)
  if (attachments === undefined) return
  const session = agent.session
  const refs = new Map<string, ImageAttachmentRef>()
  const positions: { seq: (typeof session.surface.nodes)[number]; images: { key: string; index: number }[] }[] = []
  for (const seq of session.surface.nodes) {
    const event = session.eventAt(seq)
    if (event?.type !== 'user/message' && event?.type !== 'tool/result') continue
    const message = session.deriveEventMessage(event)
    if (message === null) continue
    const images: { key: string; index: number }[] = []
    let index = 0
    for (const block of message.content) {
      if (block.type !== 'image') continue
      const occurrence = index++
      if (block.offloaded) continue
      const key = imageKey(block.attachment)
      refs.set(key, block.attachment)
      images.push({ key, index: occurrence })
    }
    if (images.length) positions.push({ seq, images })
  }
  // The first prompt is admitted after pre-step. Bind its turn even without prior images.
  // A transport error is not evidence of deletion. Never offload on that basis.
  const lost = await (async () => {
    if (refs.size) bindSessionReader(grant, agent)
    return attachments.prepareImages(agent, [...refs.values()], turn)
  })().catch(() => {
    signal.throwIfAborted()
    return undefined
  })
  signal.throwIfAborted()
  if (!lost?.size) return
  const targets = positions.map(({ seq, images }) => ({
    seq, imageIndexes: images.filter(image => lost.has(image.key)).map(image => image.index),
  })).filter(target => target.imageIndexes.length)
  if (targets.length) session.append('image/offload', { targets })
}

function sendJson(request: IncomingMessage, response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...(!request.complete ? { connection: 'close' } : {}),
  })
  response.end(JSON.stringify(value))
}

function readRef(parameters: URLSearchParams): FileAttachmentRef {
  const id = parameters.get('attachmentId')
  const name = parameters.get('name')
  const size = parameters.get('bytes')
  if (id === null || !/^sha256:[a-f0-9]{64}$/u.test(id)
    || name === null || !name || name.length > 255 || /[\x00-\x1f\u007f]/u.test(name)
    || size === null || !/^\d+$/u.test(size) || !Number.isSafeInteger(Number(size))) {
    throw new AttachmentError('Attachment reference is invalid.', 'INVALID_ATTACHMENT_REF')
  }
  return { attachmentId: AttachmentId(id), name, bytes: Number(size) }
}

async function* requestBytes(request: IncomingMessage, signal: AbortSignal): AsyncIterable<Uint8Array> {
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    signal.throwIfAborted()
    yield Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
  }
}

async function download(ctx: Context, ref: FileAttachmentRef, response: ServerResponse, signal: AbortSignal): Promise<void> {
  const attachments = scopedAttachments(ctx)
  if (attachments === undefined) throw denied()
  const stream = attachments.readFileStream(ref, signal)[Symbol.asyncIterator]()
  try {
    const first = await stream.next()
    signal.throwIfAborted()
    response.writeHead(200, {
      'content-type': 'application/octet-stream',
      'content-disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(Buffer.from(ref.name).toString('utf8'))
        .replace(/['()*]/g, character => '%' + character.charCodeAt(0).toString(16)),
      'content-length': ref.bytes,
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    })
    // Pipe the iterator directly. Wrapping it in another Readable adds redundant HTTP close listeners.
    await pipeline((async function* () {
      if (!first.done) yield first.value
      for (;;) {
        const chunk = await stream.next()
        if (chunk.done) return
        yield chunk.value
      }
    })(), response, { signal })
  } finally { await stream.return?.() }
}

export const name = 'enterprise-attachment-scope'
export const inject = ['connection', 'userAuth', 'agents', sessionOwnershipKey]

export function apply(ctx: Context): void {
  const scopes = new AttachmentScopes(ctx)
  ctx.provide(attachmentScopeKey, scopes)
  ctx.inject(['platform.accountFiles'], async active => {
    await active.plugin(WorkspaceAttachments).await()
  })
  ctx.on('connection/request', async (request, response, next) => {
    const url = new URL(request.url ?? '/', 'http://localhost')
    const isUpload = url.pathname === uploadPath && request.method === 'POST'
    const isDownload = url.pathname === downloadPath && request.method === 'GET'
    if (!isUpload && !isDownload) return next()

    const admission = ctx.connection.admit(request)
    if ('rejection' in admission) return sendJson(request, response, admission.rejection, { ok: false })
    const subject = admission.peer
    // Admission, account ownership and the live peer signal bind every upload.
    const canUpload = () => String(subject.principal.kind) === 'dshAccount' && !subject.signal.aborted
    if (isUpload && !canUpload()) return sendJson(request, response, 403, { ok: false })
    const abort = new AbortController()
    const close = () => { if (!response.writableEnded) abort.abort() }
    response.once('close', close)
    const signal = AbortSignal.any([abort.signal, subject.signal])
    let uploadScope: AttachmentScope | undefined
    try {
      const session = url.searchParams.get('sessionId')
      if (!session) return sendJson(request, response, 400, { ok: false, error: { code: 'gateway/bad-request' } })
      if (isUpload && request.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/octet-stream') {
        return sendJson(request, response, 415, { ok: false, error: { code: 'gateway/bad-request' } })
      }
      const value = await scopes.withPeer(subject, session, signal, async () => {
        const scope = scopes.current()!
        if (isDownload) return download(ctx, readRef(url.searchParams), response, scope.signal)

        if (!canUpload()) throw denied()
        uploadScope = scope
        const sessionId = SessionId(session)
        const service = ctx.get('fileUploads') as FileUploads | undefined
        if (service === undefined || ctx.agents.get(sessionId) === undefined) {
          throw new RemoteError('session/not-found', 'Open the session before uploading files', { sessionId })
        }
        const mediaType = url.searchParams.get('mediaType')
        const name = url.searchParams.get('name') ?? undefined
        const upload = { sessionId, name, data: requestBytes(request, scope.signal), signal: scope.signal }
        return mediaType === null ? service.uploadStream(upload) : service.uploadImageStream({ ...upload, mediaType })
      })
      if (isUpload) sendJson(request, response, 200, { ok: true, value })
    } catch (error) {
      if (response.destroyed) return
      if (response.headersSent || signal.aborted) { response.destroy(); return }
      const failure = remoteErrorOf(error)
      if (failure?.code === 'remote-access/denied') return sendJson(request, response, 403, { ok: false, error: failure })
      if (uploadScope) reportUploadFailure(ctx, request, uploadScope, error, failure)
      const attachment = ctx.get('attachments')?.isAttachmentError(error) ? error as AttachmentError : undefined
      const safeFailure = failure?.code === 'gateway/internal' ? undefined : failure
      const status = isUpload ? 200 : attachment?.code === 'ATTACHMENT_NOT_FOUND' ? 404 : attachment === undefined ? 503 : 400
      sendJson(request, response, status, {
        ok: false,
        error: safeFailure ?? (attachment === undefined
          ? { code: 'gateway/internal', message: 'Attachment unavailable', details: {} }
          : { code: 'session/attachment-invalid', message: attachment.message, details: { reason: attachment.code } }),
      })
    } finally { response.off('close', close) }
  }, { prepend: true })

  ctx.on('tools/execute', (exec, next) => exec.agent === undefined ? next() : scopes.withSession(exec.agent.id, exec.signal, next))
  ctx.on('agent/pre-step', async ({ agent, turn, signal }, next) => {
    setChatInputs(agent, [])
    const decision = await next()
    await scopes.withSession(agent.id, signal, async () => {
      const scope = scopes.current()
      if (scope !== undefined) await offloadLostImages(ctx, agent, turn, scope)
    })
    return decision
  })
  ctx.on('llm/stream', function (options, next) {
    const usesAttachments = options.messages.some(message => message.content.some(part => part.type === 'file' || part.type === 'image'))
    if (!usesAttachments) return next()
    if (options.sessionId === undefined) throw denied()
    const files = fileRefs(options.messages)
    const images = new Map<string, ImageAttachmentRef>()
    for (const message of options.messages) for (const part of message.content) {
      if (part.type === 'image' && !part.offloaded) images.set(imageKey(part.attachment), part.attachment)
    }
    return scopes.modelStream(options.sessionId, options.signal, async scope => {
      const agent = ctx.agents.get(SessionId(scope.sessionId))
      if (images.size || files.length) {
        const attachments = scopedAttachments(ctx)
        if (!agent || !attachments) throw denied()
        bindSessionReader(scope, agent)
        if (images.size) await attachments.prepareImages(agent, [...images.values()])
      }
      return prepareFilePaths(ctx, scope, files)
    }, next)
  }, { prepend: true })
}
