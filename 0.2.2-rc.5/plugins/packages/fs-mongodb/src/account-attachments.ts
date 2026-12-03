import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import {
  AttachmentError, AttachmentStore, type FileAttachmentRef, type ImageAttachmentRef, type ImageRequestTarget,
  type SaveFileAttachment, type SaveFileStreamAttachment, type SaveImageAttachment,
} from '@deepseek-ai/dsh-attachment'
import type { RequestMessage } from '@deepseek-ai/dsh-llm'
import { RemoteAttachmentConfig, RemoteAttachmentStore } from '../shared/file-storage/attachments.js'
import type { BinaryFileStore } from '../shared/file-storage/store.js'
import { validateKey, validatePrefix } from '../shared/file-storage/store.js'
import { withPersistenceOwnership } from '../shared/file-storage/lazy.js'
import type {} from './index.js'
import { resolvePersistenceOwnership } from './ownership.js'

const attachmentScopeKey = 'platform.attachmentScope.v1'

interface AttachmentScope {
  readonly accountId: string
  readonly sessionId: string
  readonly signal: AbortSignal
}

interface AttachmentScopeReader {
  readonly version: 1
  current(): AttachmentScope | undefined
}

function scopeUnavailable(): AttachmentError {
  return new AttachmentError('Attachment storage requires an authorized account session.', 'ATTACHMENT_NOT_FOUND')
}

/** Keep all GridFS objects for an authorized scope behind an immutable prefix on the same pool. */
function scopedStore(parent: BinaryFileStore, prefix: string, authorize: (signal?: AbortSignal) => AbortSignal): BinaryFileStore {
  const key = (value: string) => { validateKey(value); return prefix + value }
  return {
    get ready() { return parent.ready },
    head: (path, signal) => parent.head(key(path), authorize(signal)),
    get: (path, limit, signal) => parent.get(key(path), limit, authorize(signal)),
    readRange: (path, range, signal) => parent.readRange(key(path), range, authorize(signal)),
    list: (path, signal) => {
      validatePrefix(path)
      return parent.list(prefix + path, authorize(signal))
    },
    put: (path, bytes, condition, signal) => parent.put(key(path), bytes, condition, authorize(signal)),
    delete: (path, version, signal) => parent.delete(key(path), version, authorize(signal)),
    close: async () => {},
  }
}

interface ActiveStore {
  readonly store: RemoteAttachmentStore
  close(): Promise<void>
}

/** The native attachment API with a server-authorized account and session required for every operation. */
export default class AccountMongoAttachments extends AttachmentStore {
  static inject = ['fileStorageMongoDB', attachmentScopeKey]
  static Config = RemoteAttachmentConfig
  readonly accountScopedAttachments = 1
  readonly imageLimits: AttachmentStore['imageLimits']
  readonly ready: Promise<void>
  private readonly backend: BinaryFileStore
  private readonly active = new Set<ActiveStore>()
  private readonly stores = new WeakMap<AttachmentScope, ActiveStore>()
  private closing = false

  constructor(ctx: Context, private readonly config: RemoteAttachmentConfig) {
    super(ctx)
    const store = ctx.fileStorageMongoDB
    const owner = config.requirePersistenceOwnership ? resolvePersistenceOwnership(ctx) : undefined
    if (config.requirePersistenceOwnership && owner === undefined) throw new Error('Account attachments require the configured persistence ownership fence.')
    this.backend = owner === undefined ? store : withPersistenceOwnership(store, owner)
    this.ready = this.backend.ready
    void this.ready.catch(() => {})

    // Reuse the official image policy without allowing the policy-only instance to serve data.
    const policyContext = new Context()
    const policyOnly = new RemoteAttachmentStore(policyContext, this.backend, {
      ...config, legacyDshHome: undefined,
      ...(config.cacheDirectory === undefined ? {} : { cacheDirectory: join(config.cacheDirectory, 'policy') }),
    }, 'account-attachment-policy')
    this.imageLimits = policyOnly.imageLimits
    const stop = async () => {
      this.closing = true
      const snapshot = [...this.active]
      try { await Promise.all(snapshot.map(entry => entry.close())) }
      finally { await policyContext.fiber.dispose() }
    }
    const removeDrain = store.registerDrain(stop)
    ctx.effect(() => async () => {
      try { await stop() }
      finally { removeDrain() }
    }, 'scoped MongoDB attachments')
  }

  protected async [Service.init](): Promise<void> { await this.ready }

  private get scope(): AttachmentScope | undefined {
    const authority = this.ctx.get(attachmentScopeKey) as AttachmentScopeReader | undefined
    return authority?.version === 1 ? authority.current() : undefined
  }

  private get selected(): RemoteAttachmentStore {
    const scope = this.scope
    if (this.closing || scope === undefined || scope.signal.aborted) throw scopeUnavailable()
    const found = this.stores.get(scope)
    if (found !== undefined) return found.store
    const account = createHash('sha256').update(scope.accountId).digest('hex')
    const session = createHash('sha256').update(scope.sessionId).digest('hex')
    const prefix = `account-attachments/v1/${account}/${session}/`
    const cacheId = 'mongo-' + createHash('sha256').update(account).update(session).digest('hex').slice(0, 32)
    const config = this.config
    const context = new Context()
    const binary = scopedStore(this.backend, prefix, signal => {
      if (this.scope !== scope) throw scopeUnavailable()
      const effective = signal === undefined ? scope.signal : AbortSignal.any([signal, scope.signal])
      effective.throwIfAborted()
      return effective
    })
    const store = new RemoteAttachmentStore(context, binary, {
      ...config, legacyDshHome: undefined,
      ...(config.cacheDirectory === undefined ? {} : { cacheDirectory: join(config.cacheDirectory, cacheId) }),
    }, cacheId)
    let closing: Promise<void> | undefined
    const retire = () => { void entry.close().catch(() => {}) }
    const entry: ActiveStore = {
      store,
      close: () => closing ??= context.fiber.dispose().finally(() => {
        scope.signal.removeEventListener('abort', retire)
        this.active.delete(entry)
        this.stores.delete(scope)
      }),
    }
    this.active.add(entry)
    this.stores.set(scope, entry)
    scope.signal.addEventListener('abort', retire, { once: true })
    return store
  }

  override async validateImage(input: SaveImageAttachment): Promise<void> { return this.selected.validateImage(input) }
  override async saveImage(input: SaveImageAttachment) { return this.selected.saveImage(input) }
  override async saveImages(inputs: readonly SaveImageAttachment[]) { return this.selected.saveImages(inputs) }
  override async readImage(ref: ImageAttachmentRef, signal?: AbortSignal) { return this.selected.readImage(ref, signal) }
  override async readImageRequest(ref: ImageAttachmentRef, target: ImageRequestTarget, signal?: AbortSignal) {
    return this.selected.readImageRequest(ref, target, signal)
  }
  override async saveFile(input: SaveFileAttachment) { return this.selected.saveFile(input) }
  override async saveFileStream(input: SaveFileStreamAttachment) { return this.selected.saveFileStream(input) }
  override async *readFileStream(ref: FileAttachmentRef, signal?: AbortSignal) {
    yield* this.selected.readFileStream(ref, signal)
  }

  override imageHostPath(ref: ImageAttachmentRef) { return this.scope === undefined ? undefined : this.selected.imageHostPath(ref) }
  override fileHostPath(ref: FileAttachmentRef) { return this.scope === undefined ? undefined : this.selected.fileHostPath(ref) }

  async prepareModelAccess(messages: readonly RequestMessage[], signal?: AbortSignal): Promise<void> {
    return this.selected.prepareModelAccess(messages, signal)
  }
}
