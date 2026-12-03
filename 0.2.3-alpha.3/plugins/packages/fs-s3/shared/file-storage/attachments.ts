import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { AttachmentError, AttachmentStore } from '@deepseek-ai/dsh-attachment'
import type { FileAttachmentRef, ImageAttachmentLimits, ImageAttachmentRef, ImageRequestTarget, RequestImageAttachment, SaveFileAttachment, SaveFileStreamAttachment, SaveImageAttachment, StoredImageAttachment } from '@deepseek-ai/dsh-attachment'
import { LocalAttachmentStore, commitPreparedImageFile, prepareImageFile, readImageFile, readRequestImageFile } from '@deepseek-ai/dsh-attachment-local'
import type { Config as LocalConfig, PreparedImageFile } from '@deepseek-ai/dsh-attachment-local'
import type { RequestMessage } from '@deepseek-ai/dsh-llm'
import type { BinaryFileStore } from './store.js'
import { StoreError } from './store.js'

/** Image admission options are inherited unchanged from the official attachment provider. */
export interface RemoteAttachmentConfig extends Omit<LocalConfig, 'dshHome'> {
  cacheDirectory?: string
  /** Optional capacity of one temporary file spool; omission adds no file admission limit. */
  maxCacheBytes?: number
  /** Explicit old DSH home, used only to import missing historical attachments on read. */
  legacyDshHome?: string
  chunkBytes?: number
  /** Platform attachments share the business writer's ownership fence. */
  requirePersistenceOwnership?: boolean
}
const { dshHome: _homeSchema, ...imageFields } = LocalAttachmentStore.Config.dict!
export const RemoteAttachmentConfig: z<RemoteAttachmentConfig> = z.object({
  ...imageFields,
  cacheDirectory: z.string(),
  legacyDshHome: z.string(),
  maxCacheBytes: z.natural().min(1),
  chunkBytes: z.natural().min(16384).max(4194304).default(1048576),
  requirePersistenceOwnership: z.boolean(),
})
const PREFIX = '.dsh/attachments/v1/'
const MANIFEST_BYTES = 4096
interface Manifest { version: 1; bytes: number; sha256: string; chunkBytes: number; chunks: number }
interface AttachmentBinaryStore extends BinaryFileStore { registerDrain?(drain: () => Promise<void>): () => void }
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
function digestId(value: string): string {
  const match = /^sha256:([a-f0-9]{64})$/.exec(value)
  if (!match?.[1]) throw new AttachmentError('Attachment reference is invalid.', 'INVALID_ATTACHMENT_REF')
  return match[1]
}
function record(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value) }

/** Remote immutable attachments; local bytes are temporary staging and can always be discarded. */
export class RemoteAttachmentStore extends AttachmentStore {
  readonly imageLimits: ImageAttachmentLimits
  readonly ready: Promise<void>
  readonly cacheDirectory: string
  private readonly helperContext = new Context()
  private readonly helper: LocalAttachmentStore
  private readonly legacyContext?: Context
  private readonly legacy?: LocalAttachmentStore
  private readonly pending = new Set<Promise<void>>()
  private readonly writes = new Set<Promise<void>>()
  private writePauses = 0
  private readonly chunkBytes: number
  private imageOperations = 0
  private readonly imageWaiters: Array<() => void> = []
  private closing?: Promise<void>

  constructor(ctx: Context, readonly store: AttachmentBinaryStore, readonly config: RemoteAttachmentConfig, identity: string) {
    super(ctx)
    if (!/^[A-Za-z0-9_-]+$/.test(identity)) throw new TypeError('Invalid attachment cache identity.')
    this.cacheDirectory = resolve(config.cacheDirectory ?? join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), '.cache', 'remote-attachments', identity))
    this.chunkBytes = config.chunkBytes ?? 1048576
    const { cacheDirectory: _cache, legacyDshHome, maxCacheBytes: _capacity, chunkBytes: _chunk, requirePersistenceOwnership, ...imageConfig } = config
    this.helper = new LocalAttachmentStore(this.helperContext, { ...imageConfig, dshHome: join(this.cacheDirectory, 'access') })
    this.imageLimits = this.helper.imageLimits
    if (legacyDshHome && !requirePersistenceOwnership) {
      this.legacyContext = new Context()
      this.legacy = new LocalAttachmentStore(this.legacyContext, { ...imageConfig, dshHome: resolve(legacyDshHome) })
    }
    this.ready = store.ready.then(async () => { await mkdir(this.cacheDirectory, { recursive: true, mode: 0o700 }) })
    void this.ready.catch(() => {})
    const removeDrain = store.registerDrain?.(() => this.close())
    ctx.effect(() => async () => { try { await this.close() } finally { removeDrain?.() } }, 'remote-attachments.operations')
    const attachmentStore = this
    ctx.on('llm/stream', async function* (options, next) {
      await attachmentStore.prepareModelAccess(options.messages, options.signal)
      yield* next()
    })
  }

  async [Service.init](): Promise<void> { await this.ready }

  private admitted(write = false): () => void {
    if (this.closing) throw new AttachmentError('Attachment storage is closing.', 'ATTACHMENT_READ_FAILED')
    if (write && this.writePauses) throw new AttachmentError('Attachment storage is being transferred; retry the upload after switching finishes.', 'ATTACHMENT_WRITE_FAILED')
    let release!: () => void
    const pending = new Promise<void>(done => { release = done })
    this.pending.add(pending)
    if (write) this.writes.add(pending)
    return () => { this.pending.delete(pending); this.writes.delete(pending); release() }
  }
  private async run<T>(operation: () => Promise<T>, write = false, signal?: AbortSignal): Promise<T> {
    const release = this.admitted(write)
    try { await this.ready; return await operation() }
    catch (error) {
      signal?.throwIfAborted()
      if (error instanceof AttachmentError) throw error
      throw new AttachmentError(write ? 'Unable to persist attachment in the selected file storage.' : 'Unable to read attachment from the selected file storage.', write ? 'ATTACHMENT_WRITE_FAILED' : 'ATTACHMENT_READ_FAILED', { cause: error })
    } finally { release() }
  }
  private async imageWork<T>(operation: () => Promise<T>): Promise<T> {
    if (this.imageOperations >= this.helper.imageCompressionConcurrency) await new Promise<void>(done => this.imageWaiters.push(done))
    this.imageOperations++
    try { return await operation() } finally { this.imageOperations--; this.imageWaiters.shift()?.() }
  }
  private async temporary<T>(operation: (directory: string) => Promise<T>): Promise<T> {
    const directory = await mkdtemp(join(this.cacheDirectory, 'stage-'))
    const within = relative(this.cacheDirectory, resolve(directory))
    if (!within || within.startsWith('..') || isAbsolute(within)) throw new Error('Temporary attachment path escaped its cache directory.')
    try { return await operation(directory) }
    finally { await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }) }
  }
  private async immutable(key: string, bytes: Uint8Array, signal?: AbortSignal): Promise<void> {
    try { await this.store.put(key, bytes, { absent: true }, signal) }
    catch (error) {
      if (!(error instanceof StoreError) || error.code !== 'CONFLICT') throw error
      const existing = await this.store.get(key, bytes.byteLength, signal)
      if (!existing || sha(existing.bytes) !== sha(bytes)) throw new AttachmentError('Existing attachment content failed integrity verification.', 'ATTACHMENT_CORRUPT')
    }
  }
  private imageKey(ref: ImageAttachmentRef): string { return `${PREFIX}images/${digestId(ref.attachmentId)}` }
  private fileKey(ref: FileAttachmentRef): string {
    this.helper.fileHostPath(ref)
    return `${PREFIX}files/${digestId(ref.attachmentId)}`
  }
  private async publishImage(prepared: PreparedImageFile): Promise<ImageAttachmentRef> {
    await this.immutable(this.imageKey(prepared.ref), prepared.data)
    await commitPreparedImageFile(this.helper.root, prepared)
    return prepared.ref
  }

  override async validateImage(input: SaveImageAttachment): Promise<void> { return this.run(() => this.helper.validateImage(input)) }
  override async saveImage(input: SaveImageAttachment): Promise<ImageAttachmentRef> {
    return this.run(async () => this.publishImage(await this.imageWork(() => prepareImageFile(input, this.imageLimits, this.helper.normalizationPolicy))), true)
  }
  override async saveImages(inputs: readonly SaveImageAttachment[]): Promise<readonly ImageAttachmentRef[]> {
    return this.run(async () => {
      this.validateImageBatch(inputs)
      const prepared = await Promise.all(inputs.map(input => this.imageWork(() => prepareImageFile(input, this.imageLimits, this.helper.normalizationPolicy))))
      const refs: ImageAttachmentRef[] = []
      for (const image of prepared) refs.push(await this.publishImage(image))
      return refs
    }, true)
  }
  private async storedImage(ref: ImageAttachmentRef, signal?: AbortSignal): Promise<StoredImageAttachment> {
    signal?.throwIfAborted()
    if (!Number.isSafeInteger(ref.bytes) || ref.bytes < 0) throw new AttachmentError('Image attachment reference size is invalid.', 'INVALID_ATTACHMENT_REF')
    const key = this.imageKey(ref)
    let content = await this.store.get(key, ref.bytes, signal)
    if (!content && this.legacy) {
      const old = await this.legacy.readImage(ref, signal)
      await this.immutable(key, old.data, signal)
      content = { key, bytes: old.data, size: old.data.byteLength, version: '' }
    }
    if (!content) throw new AttachmentError('Image attachment object is missing.', 'ATTACHMENT_NOT_FOUND')
    await commitPreparedImageFile(this.helper.root, { ref, data: content.bytes })
    signal?.throwIfAborted()
    return readImageFile(this.helper.root, ref, signal)
  }
  override async readImage(ref: ImageAttachmentRef, signal?: AbortSignal): Promise<StoredImageAttachment> { return this.run(() => this.storedImage(ref, signal), false, signal) }
  override imageHostPath(ref: ImageAttachmentRef): string | undefined {
    const path = this.helper.imageHostPath(ref)
    return existsSync(path) ? path : undefined
  }
  override fileHostPath(ref: FileAttachmentRef): string | undefined {
    const path = this.helper.fileHostPath(ref)
    return existsSync(path) ? path : undefined
  }
  /** Restore read-only execution paths for durable references before LLM handle projection.
   * @param messages - unchanged model request history.
   * @param signal - cancellation for cache restoration.
   */
  async prepareModelAccess(messages: readonly RequestMessage[], signal?: AbortSignal): Promise<void> {
    return this.run(async () => {
      const seen = new Set<string>()
      for (const message of messages) for (const block of message.content) {
        if (block.type !== 'file' && block.type !== 'image') continue
        const key = block.type + ':' + JSON.stringify(block.attachment)
        if (seen.has(key)) continue
        seen.add(key)
        signal?.throwIfAborted()
        if (block.type === 'image') await this.storedImage(block.attachment, signal)
        else {
          try { for await (const _chunk of this.helper.readFileStream(block.attachment, signal)) { /* Verify the cached immutable bytes. */ } }
          catch (error) {
            signal?.throwIfAborted()
            if (!(error instanceof AttachmentError) || error.code !== 'ATTACHMENT_NOT_FOUND') throw error
            const saved = await this.helper.saveFileStream({ data: this.readFileStream(block.attachment, signal), name: block.attachment.name, signal })
            if (saved.attachmentId !== block.attachment.attachmentId || saved.bytes !== block.attachment.bytes || saved.name !== block.attachment.name) throw new AttachmentError('Restored attachment does not match its reference.', 'ATTACHMENT_CORRUPT')
          }
        }
      }
    }, false, signal)
  }
  /** Refuse new uploads and drain accepted writes while a manager transfers immutable objects.
   * @returns idempotent callback restoring upload admission after the switch or rollback.
   */
  async pauseWrites(): Promise<() => void> {
    if (this.closing) throw new AttachmentError('Attachment storage is closing.', 'ATTACHMENT_WRITE_FAILED')
    this.writePauses++
    await Promise.all([...this.writes])
    let released = false
    return () => { if (!released) { released = true; this.writePauses-- } }
  }
  override async readImageRequest(ref: ImageAttachmentRef, target: ImageRequestTarget, signal?: AbortSignal): Promise<RequestImageAttachment> {
    return this.run(async () => {
      const image = await this.storedImage(ref, signal)
      return this.temporary(directory => this.imageWork(() => readRequestImageFile(directory, image, target, { minShrinkFactor: 1.1, byteHeadroom: 0.95 }, signal)))
    }, false, signal)
  }

  override async saveFile(input: SaveFileAttachment): Promise<FileAttachmentRef> {
    return this.run(() => this.persistFile({ name: input.name, data: (async function* () { yield input.data })() }), true)
  }
  override async saveFileStream(input: SaveFileStreamAttachment): Promise<FileAttachmentRef> { return this.run(() => this.persistFile(input), true, input.signal) }
  private async persistFile(input: SaveFileStreamAttachment): Promise<FileAttachmentRef> {
    input.signal?.throwIfAborted()
    return this.temporary(async directory => {
      const context = new Context(), local = new LocalAttachmentStore(context, { dshHome: directory })
      try {
        const capacity = this.config.maxCacheBytes
        const source = input.data
        const bounded = (async function* () {
          let bytes = 0
          for await (const chunk of source) {
            input.signal?.throwIfAborted()
            bytes += chunk.byteLength
            if (capacity !== undefined && bytes > capacity) throw new AttachmentError('Temporary attachment storage capacity was exceeded.', 'ATTACHMENT_WRITE_FAILED')
            yield chunk
          }
        })()
        const ref = await local.saveFileStream({ ...input, data: bounded })
        const key = this.fileKey(ref)
        const stream = createReadStream(local.fileHostPath(ref), { highWaterMark: this.chunkBytes, ...(input.signal ? { signal: input.signal } : {}) })
        const hash = createHash('sha256')
        let part = 0, bytes = 0
        try {
          for await (const value of fixedChunks(stream, this.chunkBytes)) {
            input.signal?.throwIfAborted()
            const chunk: Uint8Array = value
            hash.update(chunk); bytes += chunk.byteLength
            await this.immutable(`${key}/chunks/${this.chunkBytes}/${part++}`, chunk, input.signal)
          }
        } finally { stream.destroy() }
        if (bytes !== ref.bytes || hash.digest('hex') !== digestId(ref.attachmentId)) throw new AttachmentError('Staged file attachment failed integrity verification.', 'ATTACHMENT_CORRUPT')
        const manifest: Manifest = { version: 1, bytes, sha256: digestId(ref.attachmentId), chunkBytes: this.chunkBytes, chunks: part }
        try { await this.store.put(`${key}/manifest.json`, Buffer.from(JSON.stringify(manifest)), { absent: true }, input.signal) }
        catch (error) {
          if (!(error instanceof StoreError) || error.code !== 'CONFLICT') throw error
          await this.manifest(ref, input.signal)
        }
        const cached = await this.helper.saveFileStream({ data: local.readFileStream(ref, input.signal), name: ref.name, signal: input.signal })
        if (cached.attachmentId !== ref.attachmentId || cached.bytes !== ref.bytes || cached.name !== ref.name) throw new AttachmentError('Cached attachment does not match its reference.', 'ATTACHMENT_CORRUPT')
        return ref
      } finally { await context.fiber.dispose() }
    })
  }
  private async manifest(ref: FileAttachmentRef, signal?: AbortSignal): Promise<Manifest> {
    const key = this.fileKey(ref), content = await this.store.get(`${key}/manifest.json`, MANIFEST_BYTES, signal)
    if (!content) {
      if (this.legacy) {
        const imported = await this.persistFile({ name: ref.name, data: this.legacy.readFileStream(ref, signal), signal })
        if (imported.attachmentId !== ref.attachmentId || imported.bytes !== ref.bytes) throw new AttachmentError('Historical attachment failed integrity verification.', 'ATTACHMENT_CORRUPT')
        return this.manifest(ref, signal)
      }
      throw new AttachmentError('File attachment object is missing.', 'ATTACHMENT_NOT_FOUND')
    }
    let value: unknown
    try { value = JSON.parse(Buffer.from(content.bytes).toString('utf8')) }
    catch (error) { throw new AttachmentError('File attachment manifest is invalid.', 'ATTACHMENT_CORRUPT', { cause: error }) }
    if (!record(value) || value.version !== 1 || value.sha256 !== digestId(ref.attachmentId) || value.bytes !== ref.bytes ||
        typeof value.bytes !== 'number' || !Number.isSafeInteger(value.bytes) || value.bytes < 0 ||
        typeof value.chunkBytes !== 'number' || !Number.isSafeInteger(value.chunkBytes) || value.chunkBytes < 16384 || value.chunkBytes > 4194304 ||
        typeof value.chunks !== 'number' || !Number.isSafeInteger(value.chunks) || value.chunks !== Math.ceil(value.bytes / value.chunkBytes)) throw new AttachmentError('File attachment manifest does not match its reference.', 'ATTACHMENT_CORRUPT')
    return { version: 1, sha256: value.sha256, bytes: value.bytes, chunkBytes: value.chunkBytes, chunks: value.chunks }
  }
  override async *readFileStream(ref: FileAttachmentRef, signal?: AbortSignal): AsyncIterable<Uint8Array> {
    try {
      const manifest = await this.run(() => this.manifest(ref, signal), false, signal), key = this.fileKey(ref), hash = createHash('sha256')
      let bytes = 0
      for (let part = 0; part < manifest.chunks; part++) {
        signal?.throwIfAborted()
        const expected = Math.min(manifest.chunkBytes, manifest.bytes - bytes)
        const content = await this.run(() => this.store.get(`${key}/chunks/${manifest.chunkBytes}/${part}`, expected, signal), false, signal)
        if (!content || content.bytes.byteLength !== expected) throw new AttachmentError('File attachment chunks are incomplete.', 'ATTACHMENT_CORRUPT')
        hash.update(content.bytes); bytes += content.bytes.byteLength
        yield content.bytes
      }
      signal?.throwIfAborted()
      if (bytes !== ref.bytes || hash.digest('hex') !== manifest.sha256) throw new AttachmentError('File attachment failed integrity verification.', 'ATTACHMENT_CORRUPT')
    } catch (error) {
      signal?.throwIfAborted()
      if (error instanceof AttachmentError) throw error
      throw new AttachmentError('Unable to read attachment from the selected file storage.', 'ATTACHMENT_READ_FAILED', { cause: error })
    }
  }
  close(): Promise<void> {
    return this.closing ??= (async () => {
      await this.ready.catch(() => {})
      await Promise.all([...this.pending])
      await this.helperContext.fiber.dispose()
      await this.legacyContext?.fiber.dispose()
    })()
  }
}

async function* fixedChunks(source: AsyncIterable<Uint8Array>, size: number): AsyncIterable<Uint8Array> {
  let buffer = Buffer.allocUnsafe(size), used = 0
  for await (const chunk of source) {
    let offset = 0
    while (offset < chunk.byteLength) {
      const length = Math.min(size - used, chunk.byteLength - offset)
      buffer.set(chunk.subarray(offset, offset + length), used)
      used += length; offset += length
      if (used === size) { yield buffer; buffer = Buffer.allocUnsafe(size); used = 0 }
    }
  }
  if (used) yield buffer.subarray(0, used)
}
