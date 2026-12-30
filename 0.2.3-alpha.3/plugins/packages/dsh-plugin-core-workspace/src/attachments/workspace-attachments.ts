import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { Context } from '@deepseek-ai/cordis'
import {
  AttachmentError, AttachmentStore, isAttachmentError, type FileAttachmentRef, type ImageAttachmentRef, type ImageRequestTarget,
  type RequestImageAttachment, type SaveFileAttachment, type SaveFileStreamAttachment, type SaveImageAttachment,
} from '@deepseek-ai/dsh-attachment'
import { LocalAttachmentStore, commitPreparedImageFile } from '@deepseek-ai/dsh-attachment-local'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { recordWorkspace } from '../account/audit.js'
import type { AttachmentScope } from './attachment-scope.js'
import { SessionFilesAccess } from './session-files.js'

// Use the public codec and stream admission policy. Only the workspace keeps a permanent copy.
async function scratch() {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-attachment-'))
  const ctx = new Context()
  const close = async () => {
    try { await ctx.fiber.dispose() }
    finally { await rm(directory, { recursive: true, force: true }) }
  }
  try {
    return { local: new LocalAttachmentStore(ctx, { dshHome: directory }), close }
  } catch (error) {
    await close()
    throw error
  }
}

async function temporary<T>(task: (local: LocalAttachmentStore) => Promise<T>) {
  const { local, close } = await scratch()
  try { return await task(local) }
  finally { await close() }
}

async function* bytes(data: Uint8Array) { yield data }

async function* capture(source: AsyncIterable<Uint8Array>, copy: Uint8Array) {
  let offset = 0
  for await (const chunk of source) {
    copy.set(chunk, offset)
    offset += chunk.byteLength
    yield chunk
  }
}

const verificationBatch = 128
// These are retention limits, not upload or model limits.
const maxTurnBytes = 32 * 1024 * 1024
const maxTurnEntries = 128
interface TurnInputs {
  readonly accountId: string
  readonly sessionId: string
  readonly turn: number
  readonly images: Map<string, Uint8Array>
  size: number
  // Keep a second bounded budget for files and encoded variants. A large file
  // must not displace the normalized originals needed for lost-image checks.
  readonly variants: Map<string, { target: ImageRequestTarget; value: Omit<RequestImageAttachment, 'attachment'> }>
  readonly files: Map<string, Uint8Array>
  extraBytes: number
}

export function imageKey(ref: ImageAttachmentRef) {
  return JSON.stringify([ref.attachmentId, ref.mediaType, ref.bytes, ref.width, ref.height])
}

function fileKey(ref: FileAttachmentRef) {
  return JSON.stringify([ref.attachmentId, ref.bytes, ref.name])
}

function missing(error: unknown) {
  if (isAttachmentError(error)) return error.code === 'ATTACHMENT_NOT_FOUND' || error.code === 'ATTACHMENT_CORRUPT'
  const code = (error as { code?: string })?.code
  return code === 'SESSION_FILE_MISSING' || code === 'SESSION_FILE_CORRUPT'
}

export class WorkspaceAttachments extends AttachmentStore {
  static inject = ['sessionPersistence']

  readonly accountScopedAttachments = 1
  readonly imageLimits: AttachmentStore['imageLimits']
  private readonly files: SessionFilesAccess
  private readonly turns = new WeakMap<Agent['session'], TurnInputs>()
  private readonly invalidated = new WeakSet<Uint8Array>()
  private readonly modelImages = new WeakMap<AttachmentScope, { ready: Map<string, Uint8Array>; cache: TurnInputs }>()
  private readonly projections = new WeakMap<AttachmentScope, Map<string, () => string | undefined>>()

  constructor(ctx: Context) {
    super(ctx)
    this.files = new SessionFilesAccess(ctx)
    ctx.on('session/event', (session, event) => {
      if (event.type === 'turn/start' || event.type === 'turn/end') this.turns.delete(session)
    })
    ctx.on('agent/disposed', ({ agent }) => { this.turns.delete(agent.session) })
    const policy = new Context()
    this.imageLimits = new LocalAttachmentStore(policy, {}).imageLimits
    ctx.effect(() => () => policy.fiber.dispose(), 'workspace image limits')
  }

  override async validateImage(input: SaveImageAttachment) {
    this.files.current()
    return temporary(local => local.validateImage(input))
  }

  override async saveImage(input: SaveImageAttachment) { return (await this.saveImages([input]))[0] }

  override async saveImages(inputs: readonly SaveImageAttachment[]) {
    this.files.current()
    return temporary(async local => {
      const refs = await local.saveImages(inputs)
      for (const ref of refs) {
        const { data } = await local.readImage(ref)
        await this.files.use(ref, undefined, true, file => file.write(bytes(data)))
      }
      return refs
    })
  }

  private async restore(local: LocalAttachmentStore, ref: ImageAttachmentRef, source: AsyncIterable<Uint8Array>) {
    const chunks: Buffer[] = []
    for await (const chunk of source) chunks.push(Buffer.from(chunk))
    await commitPreparedImageFile(local.root, { ref, data: Buffer.concat(chunks) })
  }

  private preparedImage(scope: AttachmentScope, key: string) {
    const data = this.modelImages.get(scope)?.ready.get(key)
    if (data && this.invalidated.has(data)) throw new AttachmentError('Image unavailable.', 'ATTACHMENT_READ_FAILED')
    return data
  }

  private async restoreImage(local: LocalAttachmentStore, ref: ImageAttachmentRef, signal?: AbortSignal) {
    if (ref.bytes > this.imageLimits.maxImageBytes) throw new AttachmentError('Invalid image size.', 'INVALID_ATTACHMENT_REF')
    const scope = this.files.current()
    signal?.throwIfAborted()
    const prepared = this.preparedImage(scope, imageKey(ref))
    if (prepared) {
      await commitPreparedImageFile(local.root, { ref, data: prepared })
      if (this.files.current() !== scope) throw new AttachmentError('Invalid session.', 'ATTACHMENT_READ_FAILED')
      return
    }
    await this.files.use(ref, signal, false, file => this.restore(local, ref, file.data()))
  }

  /** Revalidate cached hashes on the execution host before every projection.
   * No transport, bytes or authorization grant is shared with another session or a peer download. */
  async prepareImages(agent: Agent, refs: readonly ImageAttachmentRef[], turn?: number) {
    const scope = this.files.current()
    const { accountId, sessionId, signal } = scope
    const session = agent.session
    const model = turn === undefined
    const started = performance.now()
    const operation = model ? 'model' : 'history'
    const lost = new Set<string>()
    if (agent.id !== sessionId || this.ctx.agents.get(agent.id) !== agent) {
      throw new AttachmentError('Invalid session.', 'ATTACHMENT_READ_FAILED')
    }
    const previous = this.turns.get(session)
    const cache: TurnInputs = previous && previous.accountId === accountId && previous.sessionId === sessionId
      && (model || previous.turn === turn) ? previous : {
        accountId, sessionId, turn: turn ?? -1, images: new Map(), size: 0, variants: new Map(), files: new Map(), extraBytes: 0,
      }
    if (!model) this.turns.set(session, cache)
    const ready = new Map<string, Uint8Array>()
    const cached: ImageAttachmentRef[] = []
    const fresh: ImageAttachmentRef[] = []
    let capacity = maxTurnBytes - cache.size
    const admitted = new Set<string>()
    for (const ref of refs) {
      if (!Number.isSafeInteger(ref.bytes) || ref.bytes < 0 || ref.bytes > this.imageLimits.maxImageBytes) continue
      const key = imageKey(ref)
      if (cache.images.has(key)) cached.push(ref)
      else {
        if (ref.bytes <= capacity && cache.images.size + admitted.size < maxTurnEntries) {
          admitted.add(key)
          capacity -= ref.bytes
        }
        // Larger histories still get their normal lost-image check and uncached model read.
        if (!model || admitted.has(key)) fresh.push(ref)
      }
    }
    if (!fresh.length && !cached.length) return lost
    const timing = (action: 'session.attachment.prepare' | 'session.attachment.ssh', count: number) =>
      recordWorkspace(this.ctx, { action, actorId: accountId, targetId: sessionId, source: 'Tool', outcome: 'success',
        details: { operation, count, durationMs: Math.round(performance.now() - started) } })
    await this.files.batch(signal, false, async batch => {
      timing('session.attachment.ssh', cached.length + fresh.length)
      for (let i = 0; i < cached.length; i += verificationBatch) {
        const slice = cached.slice(i, i + verificationBatch)
        const status = await batch.verify(slice)
        for (const [index, ref] of slice.entries()) {
          const key = imageKey(ref)
          const data = cache.images.get(key)
          if (status[index] === 'ok' && data) ready.set(key, data)
          else {
            if (data) {
              this.invalidated.add(data)
              cache.size -= data.byteLength
              cache.images.delete(key)
            }
            const variant = cache.variants.get(key)
            if (variant) { cache.extraBytes -= variant.value.bytes; cache.variants.delete(key) }
            if (model && status[index] === 'corrupt') {
              throw new AttachmentError('Image integrity check failed.', 'ATTACHMENT_CORRUPT')
            }
            if (status[index] === 'missing' || status[index] === 'corrupt') lost.add(key)
            else throw new AttachmentError('Invalid verification result.', 'ATTACHMENT_READ_FAILED')
          }
        }
      }

      let cursor = 0
      const worker = async () => {
        while (cursor < fresh.length) {
          signal.throwIfAborted()
          const ref = fresh[cursor++]
          const key = imageKey(ref)
          try {
            const { data } = await temporary(async local => {
              await this.restore(local, ref, batch.file(ref).data())
              return local.readImage(ref, signal)
            })
            if (admitted.has(key)) ready.set(key, data)
          } catch (error) {
            signal.throwIfAborted()
            if (model) throw error
            if (missing(error)) lost.add(key)
          }
        }
      }
      const results = await Promise.allSettled(Array.from({ length: Math.min(4, fresh.length) }, worker))
      for (const result of results) if (result.status === 'rejected') throw result.reason
    })
    if (this.files.current() !== scope || this.ctx.agents.get(agent.id) !== agent || session !== agent.session) {
      throw new AttachmentError('Invalid session.', 'ATTACHMENT_READ_FAILED')
    }
    for (const [key, data] of ready) {
      // Another grant may have evicted a verified hit while we read fresh images.
      if (!admitted.has(key)) {
        if (cache.images.get(key) !== data) throw new AttachmentError('Image unavailable.', 'ATTACHMENT_READ_FAILED')
        continue
      }
      if (!cache.images.has(key) && cache.size + data.byteLength <= maxTurnBytes && cache.images.size < maxTurnEntries) {
        cache.images.set(key, data)
        cache.size += data.byteLength
      }
    }
    if (model) {
      if (lost.size) throw new AttachmentError('Image unavailable.', 'ATTACHMENT_NOT_FOUND')
      this.modelImages.set(scope, { ready, cache })
      signal.addEventListener('abort', () => this.modelImages.delete(scope), { once: true })
    }
    timing('session.attachment.prepare', ready.size)
    return lost
  }

  override async readImage(ref: ImageAttachmentRef, signal?: AbortSignal) {
    const result = await temporary(async local => {
      await this.restoreImage(local, ref, signal)
      return local.readImage(ref, signal)
    })
    this.preparedImage(this.files.current(), imageKey(ref))
    return result
  }

  override async readImageRequest(ref: ImageAttachmentRef, target: ImageRequestTarget, signal?: AbortSignal) {
    const scope = this.files.current()
    signal?.throwIfAborted()
    const model = this.modelImages.get(scope)
    const key = imageKey(ref)
    const prepared = this.preparedImage(scope, key)
    // Only bytes verified for this model grant are eligible. A peer read or
    // download never receives the model's cache, even in the same session.
    const cache = prepared && model?.cache.images.get(key) === prepared ? model.cache : undefined
    const hit = cache?.variants.get(key)
    if (hit && hit.target.width === target.width && hit.target.height === target.height
      && hit.target.maxImageBytes === target.maxImageBytes && hit.target.imageTargetBytes === target.imageTargetBytes) {
      return { ...hit.value, attachment: ref, data: new Uint8Array(hit.value.data) }
    }
    const result = await temporary(async local => {
      await this.restoreImage(local, ref, signal)
      return local.readImageRequest(ref, target, signal)
    })
    signal?.throwIfAborted()
    if (this.files.current() !== scope) throw new AttachmentError('Invalid session.', 'ATTACHMENT_READ_FAILED')
    this.preparedImage(scope, key)
    if (cache && cache.images.get(key) === prepared) {
      const extraBytes = cache.extraBytes - (cache.variants.get(key)?.value.bytes ?? 0) + result.bytes
      if (extraBytes <= maxTurnBytes) {
        const { attachment, ...value } = result
        cache.variants.set(key, { target: { ...target }, value: { ...value, data: new Uint8Array(value.data) } })
        cache.extraBytes = extraBytes
      }
    }
    return result
  }

  override saveFile(input: SaveFileAttachment) {
    return this.saveFileStream({ name: input.name, data: bytes(input.data) })
  }

  override async saveFileStream(input: SaveFileStreamAttachment) {
    const scope = this.files.current()
    const signal = input.signal ? AbortSignal.any([scope.signal, input.signal]) : scope.signal
    return temporary(async local => {
      const ref = await local.saveFileStream({ ...input, signal })
      await this.files.use(ref, signal, true, file => file.write(local.readFileStream(ref, signal)))
      return ref
    })
  }

  override async *readFileStream(ref: FileAttachmentRef, signal?: AbortSignal) {
    // Keep the account handle alive exactly as long as the HTTP consumer reads.
    const done = new AbortController()
    const bound = signal ? AbortSignal.any([done.signal, signal]) : done.signal
    const stream = new PassThrough()
    const transfer = this.files.use(ref, bound, false, async file => {
      await pipeline(file.data(), stream, { end: false, signal: bound })
    }).then(() => { stream.end() }, error => { stream.destroy(error) })
    try { yield* stream }
    finally { done.abort(); await transfer }
  }

  override fileHostPath(ref: FileAttachmentRef) {
    const scope = this.ctx.get('platform.attachmentScope') as { current(): AttachmentScope | undefined } | undefined
    const current = scope?.current()
    return current && this.projections.get(current)?.get(fileKey(ref))?.()
  }

  /** The native LLM maps a real, verified host file to a path in the execution environment. */
  async project(scope: AttachmentScope, refs: Iterable<FileAttachmentRef>, agent: Agent) {
    const paths = new Map<string, string>()
    const { local, close } = await scratch()
    let closing: Promise<void> | undefined
    const dispose = () => {
      this.projections.delete(scope)
      paths.clear()
      return closing ??= close()
    }
    try {
      if (this.files.current() !== scope || agent.id !== scope.sessionId || this.ctx.agents.get(agent.id) !== agent) {
        throw new AttachmentError('Invalid session.', 'ATTACHMENT_READ_FAILED')
      }
      const turn = this.turns.get(agent.session)
      const cache = turn && turn.accountId === scope.accountId && turn.sessionId === scope.sessionId ? turn : undefined
      const inputs = Array.from(refs, ref => {
        const key = fileKey(ref)
        return { ref, key, retained: cache?.files.get(key) }
      })
      const hosts = new Map<string, () => string | undefined>()
      // A fresh scope, session header, mapping and scratch directory per request.
      // Only verified file content can survive between steps of the same turn.
      await this.files.batch(scope.signal, false, async batch => {
        const cached = inputs.filter(input => input.retained)
        const verified = new Set<string>()
        for (let i = 0; i < cached.length; i += verificationBatch) {
          const slice = cached.slice(i, i + verificationBatch)
          const status = await batch.verify(slice.map(input => input.ref))
          for (const [index, { key, retained }] of slice.entries()) {
            if (status[index] === 'ok') verified.add(key)
            else if (cache && retained && cache.files.get(key) === retained) {
              cache.files.delete(key)
              cache.extraBytes -= retained.byteLength
            }
          }
        }
        for (const { ref, key, retained } of inputs) {
          scope.signal.throwIfAborted()
          if (retained && (!verified.has(key) || cache?.files.get(key) !== retained)) continue
          try {
            const file = batch.file(ref)
            const copy = !retained && cache && cache.extraBytes + ref.bytes <= maxTurnBytes && cache.files.size < maxTurnEntries
              ? new Uint8Array(ref.bytes) : undefined
            const data = retained ? bytes(retained) : copy ? capture(file.data(), copy) : file.data()
            const stored = await local.saveFileStream({ data, name: ref.name, signal: scope.signal })
            if (stored.attachmentId !== ref.attachmentId || stored.bytes !== ref.bytes || stored.name !== ref.name) continue
            if (copy && cache && !cache.files.has(key) && cache.extraBytes + copy.byteLength <= maxTurnBytes
              && cache.files.size < maxTurnEntries) {
              cache.files.set(key, copy)
              cache.extraBytes += copy.byteLength
            }
            const host = local.fileHostPath(ref)
            const dataAtPublication = retained ?? cache?.files.get(key)
            hosts.set(key, () => !dataAtPublication || cache?.files.get(key) === dataAtPublication ? host : undefined)
            paths.set(host, file.path)
          } catch {
            scope.signal.throwIfAborted()
            this.ctx.logger.debug('Attachment is unavailable for this request')
          }
        }
      })
      scope.signal.throwIfAborted()
      for (const resolve of hosts.values()) {
        if (!resolve()) throw new AttachmentError('File unavailable.', 'ATTACHMENT_READ_FAILED')
      }
      this.projections.set(scope, hosts)
      scope.signal.addEventListener('abort', () => { void dispose().catch(() => {}) }, { once: true })
      return { paths, dispose }
    } catch (error) {
      await dispose()
      throw error
    }
  }
}
