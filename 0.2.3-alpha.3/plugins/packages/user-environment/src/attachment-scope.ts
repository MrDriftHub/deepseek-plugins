import { AsyncLocalStorage } from 'node:async_hooks'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { Context } from '@deepseek-ai/cordis'
import { AttachmentError, AttachmentId, isAttachmentError, type AttachmentStore, type FileAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-compaction-image-offload/projection'
import type { RequestMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-tools'
import { RemoteError, remoteErrorOf, type PeerScope } from '@deepseek-ai/dsh-typert-protocol'
import type { UserExecutionService } from './central-execution.js'
import { stageExecutionAttachment, withExecutionAttachmentPaths } from './execution-attachments.js'
import { ordinaryService } from './ordinary-session.js'
import { assertAccountId } from './policy.js'

export const attachmentScopeKey = 'platform.attachmentScope.v1'
const sessionOwnershipKey = 'platform.sessionOwnership.v1'
const uploadPath = '/api/session/uploadFileBinary'
const downloadPath = '/api/session/downloadFileBinary'

interface SessionOwnership {
  readonly version: 1
  ownsSession(accountId: string, sessionId: string): boolean
  isOrdinarySession?(accountId: string, sessionId: string): boolean
  accountOfSession?(sessionId: string): string | undefined
}

interface AccountAuthority {
  identityOf(peer: PeerScope): { readonly user: { readonly id: string } } | undefined
}

interface ScopedAttachmentStore extends AttachmentStore {
  readonly accountScopedAttachments: 1
  prepareFileHostPath?(ref: FileAttachmentRef, signal?: AbortSignal): Promise<string>
}

function scopedAttachments(ctx: Context): ScopedAttachmentStore | undefined {
  const backend = ctx.get('attachments') as ScopedAttachmentStore | undefined
  return backend?.accountScopedAttachments === 1 ? backend : undefined
}

/** Server-only, short-lived account/session authorization for the attachment provider. */
export interface AttachmentScope {
  readonly accountId: string
  readonly sessionId: string
  readonly signal: AbortSignal
}

export interface AttachmentScopeV1 {
  readonly version: 1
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

class AttachmentScopes implements AttachmentScopeV1 {
  readonly version = 1
  private readonly local = new AsyncLocalStorage<ScopeLifetime>()
  private readonly lifetime = new AbortController()

  constructor(private readonly ctx: Context) {
    ctx.effect(() => () => this.lifetime.abort(), 'attachment authorization')
  }

  current(): AttachmentScope | undefined {
    const active = this.local.getStore()
    if (active === undefined || active.scope.signal.aborted) return
    if (!active.authorize()) { active.stop(); return }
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
    prepare: (scope: AttachmentScope) => Promise<ReadonlyMap<string, string>>,
    next: () => AsyncIterable<T>,
  ): AsyncIterable<T> {
    const grant = this.sessionGrant(id, signal)
    let mapping: ReadonlyMap<string, string> = new Map()
    const inScope = <Value>(operation: () => Value) => this.local.run(grant,
      () => withExecutionAttachmentPaths(mapping, () => this.current() !== undefined, operation))
    let reader: AsyncIterator<T> | undefined
    try {
      mapping = await this.local.run(grant, () => prepare(grant.scope))
      reader = inScope(() => next()[Symbol.asyncIterator]())
      for (;;) {
        grant.scope.signal.throwIfAborted()
        if (this.local.run(grant, () => this.current()) === undefined) throw denied()
        const item = await inScope(() => reader!.next())
        if (item.done) return
        if (this.local.run(grant, () => this.current()) === undefined) throw denied()
        yield item.value
      }
    } finally {
      try { await inScope(() => reader?.return?.()) }
      finally { grant.stop() }
    }
  }

  private identity(peer: PeerScope): string | undefined {
    if (String(peer.principal.kind) !== 'dshAccount' || peer.signal.aborted) return
    return (this.ctx.get('userAuth') as AccountAuthority | undefined)?.identityOf(peer)?.user.id
  }

  private get owners(): SessionOwnership | undefined {
    const state = this.ctx.get(sessionOwnershipKey) as SessionOwnership | undefined
    return state?.version === 1 ? state : undefined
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

function fileRefs(messages: readonly RequestMessage[]): Iterable<FileAttachmentRef> {
  const files = new Map<string, FileAttachmentRef>()
  for (const { content } of messages) for (const part of content) {
    if (part.type === 'file') files.set(JSON.stringify(part.attachment), part.attachment)
  }
  return files.values()
}

async function prepareFilePaths(ctx: Context, scope: AttachmentScope, files: Iterable<FileAttachmentRef>): Promise<ReadonlyMap<string, string>> {
  const mapping = new Map<string, string>()
  const attachments = scopedAttachments(ctx)
  const agent = ctx.agents.get(SessionId(scope.sessionId))
  const ownership = ctx.get(sessionOwnershipKey) as SessionOwnership | undefined
  const ordinary = ownership?.isOrdinarySession?.(scope.accountId, scope.sessionId)
  const workspace = ordinary ? agent?.ctx.get('workingDirectory')?.get(agent.session) : agent?.session.header.cwd
  const execution = ctx.get('userExecution') as UserExecutionService | undefined
  if (attachments === undefined || execution === undefined || workspace === undefined || agent === undefined) return mapping
  if (ordinary && !ordinaryService(ctx)?.accepts(scope.accountId, scope.sessionId, workspace)) throw denied()
  for (const ref of files) {
    scope.signal.throwIfAborted()
    try {
      const hostPath = attachments.fileHostPath(ref) ?? await attachments.prepareFileHostPath?.(ref, scope.signal)
      if (hostPath === undefined) continue
      const subprocess = execution.provider('subprocess', agent)
      const destination = await stageExecutionAttachment({
        attachments, subprocess, sessionId: scope.sessionId, workspace, ref, signal: scope.signal,
      })
      if (ctx.agents.get(SessionId(scope.sessionId)) !== agent) throw denied()
      mapping.set(hostPath, destination)
    } catch {
      scope.signal.throwIfAborted()
      // The native projection can retain the reference with an unavailable path.
      ctx.logger.debug('Could not make one conversation attachment readable by the execution environment')
    }
  }
  return mapping
}

async function offloadLostImages(ctx: Context, agent: Agent, signal: AbortSignal): Promise<void> {
  const attachments = scopedAttachments(ctx)
  if (attachments === undefined) return
  const session = agent.session
  const targets: { seq: (typeof session.surface.nodes)[number]; imageIndexes: number[] }[] = []
  const checked = new Map<string, boolean>()
  for (const seq of session.surface.nodes) {
    const event = session.eventAt(seq)
    if (event?.type !== 'user/message' && event?.type !== 'tool/result') continue
    const message = session.deriveEventMessage(event)
    if (message === null) continue
    const imageIndexes: number[] = []
    let index = 0
    for (const block of message.content) {
      if (block.type !== 'image') continue
      const occurrence = index++
      if (block.offloaded) continue
      const key = JSON.stringify(block.attachment)
      let lost = checked.get(key)
      if (lost === undefined) {
        try { await attachments.readImage(block.attachment, signal); lost = false }
        catch (error) {
          signal.throwIfAborted()
          lost = isAttachmentError(error)
            && (error.code === 'ATTACHMENT_NOT_FOUND' || error.code === 'ATTACHMENT_CORRUPT')
        }
        checked.set(key, lost)
      }
      if (lost) imageIndexes.push(occurrence)
    }
    if (imageIndexes.length) targets.push({ seq, imageIndexes })
  }
  signal.throwIfAborted()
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
    await pipeline(Readable.from((async function* () {
      if (!first.done) yield first.value
      for (;;) {
        const chunk = await stream.next()
        if (chunk.done) return
        yield chunk.value
      }
    })()), response, { signal })
  } finally { await stream.return?.() }
}

export const name = 'enterprise-attachment-scope'
export const inject = ['connection', 'userAuth', 'agents', sessionOwnershipKey]

export function apply(ctx: Context): void {
  const scopes = new AttachmentScopes(ctx)
  ctx.provide(attachmentScopeKey, scopes)
  ctx.on('connection/request', async (request, response, next) => {
    const url = new URL(request.url ?? '/', 'http://localhost')
    const isUpload = url.pathname === uploadPath && request.method === 'POST'
    const isDownload = url.pathname === downloadPath && request.method === 'GET'
    if (!isUpload && !isDownload) return next()

    const admission = ctx.connection.admit(request)
    if ('rejection' in admission) return sendJson(request, response, admission.rejection, { ok: false })
    const subject = admission.peer
    const abort = new AbortController()
    const close = () => { if (!response.writableEnded) abort.abort() }
    response.once('close', close)
    const signal = AbortSignal.any([abort.signal, subject.signal])
    try {
      const session = url.searchParams.get('sessionId')
      if (!session) return sendJson(request, response, 400, { ok: false, error: { code: 'gateway/bad-request' } })
      if (isUpload && request.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/octet-stream') {
        return sendJson(request, response, 415, { ok: false, error: { code: 'gateway/bad-request' } })
      }
      const value = await scopes.withPeer(subject, session, signal, async () => {
        const scopedSignal = scopes.current()!.signal
        if (isDownload) return download(ctx, readRef(url.searchParams), response, scopedSignal)

        const sessionId = SessionId(session)
        const service = ctx.get('fileUploads') as FileUploads | undefined
        if (service === undefined || ctx.agents.get(sessionId) === undefined) {
          throw new RemoteError('session/not-found', 'Open the session before uploading files', { sessionId })
        }
        const mediaType = url.searchParams.get('mediaType')
        const name = url.searchParams.get('name') ?? undefined
        const upload = { sessionId, name, data: requestBytes(request, scopedSignal), signal: scopedSignal }
        return mediaType === null ? service.uploadStream(upload) : service.uploadImageStream({ ...upload, mediaType })
      })
      if (isUpload) sendJson(request, response, 200, { ok: true, value })
    } catch (error) {
      if (response.destroyed) return
      if (response.headersSent || signal.aborted) { response.destroy(); return }
      const failure = remoteErrorOf(error)
      if (failure?.code === 'remote-access/denied') return sendJson(request, response, 403, { ok: false, error: failure })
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
  ctx.on('agent/pre-step', async ({ agent, signal }, next) => {
    const decision = await next()
    await scopes.withSession(agent.id, signal, async () => {
      const scope = scopes.current()
      if (scope !== undefined) await offloadLostImages(ctx, agent, scope.signal)
    })
    return decision
  })
  ctx.on('llm/stream', function (options, next) {
    const usesAttachments = options.messages.some(message => message.content.some(part => part.type === 'file' || part.type === 'image'))
    if (!usesAttachments) return next()
    if (options.sessionId === undefined) throw denied()
    const files = fileRefs(options.messages)
    return scopes.modelStream(options.sessionId, options.signal, scope => prepareFilePaths(ctx, scope, files), next)
  }, { prepend: true })
}
