import type { Context } from '@deepseek-ai/cordis'
import { RemoteAttachmentConfig, RemoteAttachmentStore } from '../shared/file-storage/attachments.js'
import { withPersistenceOwnership } from '../shared/file-storage/lazy.js'
import { resolvePersistenceOwnership } from './ownership.js'
import type {} from './index.js'


export default class S3AttachmentStore extends RemoteAttachmentStore {
  static inject = ['fileStorageS3']
  static Config = RemoteAttachmentConfig
  constructor(ctx: Context, config: RemoteAttachmentConfig) {
    const store = ctx.fileStorageS3
    const owner = config.requirePersistenceOwnership ? resolvePersistenceOwnership(ctx) : undefined
    if (config.requirePersistenceOwnership && !owner) throw new Error('Platform attachment mode requires the persistenceOwnership service.')
    super(ctx, owner ? withPersistenceOwnership(store, owner) : store, config, owner ? 'platform' : `s3_${store.attachmentScope ?? store.namespace}`)
  }
}
