import type { Context } from '@deepseek-ai/cordis'
import { ManagedFileSystem } from '../shared/file-storage/materialized.js'
import type {} from './index.js'

/** Managed local execution paths backed by the selected MongoDB store. */
export default class MongoFileSystem extends ManagedFileSystem {
  static inject = ['fileStorageMongoDB','sandboxPolicy']
  constructor(ctx: Context) {
    const store = ctx.fileStorageMongoDB
    super(ctx,store,{provider:'mongodb',workspaceRoot:store.workspaceRoot,stateDirectory:store.stateDirectory,workspaceId:store.workspaceId,syncIntervalMs:store.syncIntervalMs,maxSyncFileBytes:store.maxSyncFileBytes,maxSyncEntries:store.maxSyncEntries})
  }
}
