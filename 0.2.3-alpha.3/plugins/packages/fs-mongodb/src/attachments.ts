import type { Context } from '@deepseek-ai/cordis'
import { RemoteAttachmentConfig, RemoteAttachmentStore } from '../shared/file-storage/attachments.js'
import { withPersistenceOwnership } from '../shared/file-storage/lazy.js'
import { resolvePersistenceOwnership } from './ownership.js'
import type {} from './index.js'
export default class MongoAttachmentStore extends RemoteAttachmentStore {
  static inject = ['fileStorageMongoDB']
  static Config = RemoteAttachmentConfig
  constructor(ctx: Context, config: RemoteAttachmentConfig) {
    const store = ctx.fileStorageMongoDB
    const owner = config.requirePersistenceOwnership ? resolvePersistenceOwnership(ctx) : undefined
    if (config.requirePersistenceOwnership && !owner) throw new Error('Platform attachment mode requires the persistenceOwnership service.')
    const identity = owner ? 'platform' : `mongodb_${store.attachmentScope ?? store.namespace}`
    super(ctx, owner ? withPersistenceOwnership(store, owner) : store, config, identity)
  }
}
