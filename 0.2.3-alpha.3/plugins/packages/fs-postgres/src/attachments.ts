import type { Context } from '@deepseek-ai/cordis'
import { RemoteAttachmentConfig, RemoteAttachmentStore } from '../shared/file-storage/attachments.js'
import type {} from '@deepseek-ai/dsh-llm'
import { withPersistenceOwnership } from '../shared/file-storage/lazy.js'
import { resolvePersistenceOwnership } from './ownership.js'
import type {} from './index.js'
export default class PostgresAttachmentStore extends RemoteAttachmentStore {
  static inject = ['fileStoragePostgres']
  static Config = RemoteAttachmentConfig
  constructor(ctx: Context, config: RemoteAttachmentConfig) {
    const store = ctx.fileStoragePostgres
    const owner = config.requirePersistenceOwnership ? resolvePersistenceOwnership(ctx) : undefined
    if (config.requirePersistenceOwnership && !owner) throw new Error('Platform attachment mode requires the persistenceOwnership service.')
    const identity = owner ? 'platform' : `postgres_${store.attachmentScope ?? store.namespace}`
    super(ctx, owner ? withPersistenceOwnership(store, owner) : store, config, identity)
    // A standalone Profile shares its filesystem with the model and tools.
    // Scoped Profiles prepare execution paths in the execution plugin.
    const attachments = this
    ctx.on('llm/stream', async function* (options, next) {
      const seen = new Set<string>()
      for (const { content } of options.messages) for (const block of content) {
        if (block.type !== 'file' && block.type !== 'image') continue
        const key = block.type + ':' + JSON.stringify(block.attachment)
        if (seen.has(key)) continue
        seen.add(key)
        options.signal?.throwIfAborted()
        if (block.type === 'file') await attachments.prepareFileHostPath(block.attachment, options.signal)
        else await attachments.readImage(block.attachment, options.signal)
      }
      yield* next()
    })
  }
}
