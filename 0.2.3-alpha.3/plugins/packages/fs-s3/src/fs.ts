/** Opt-in filesystem adapter. Enabling this replaces the realm's existing ctx.fs. */
import type { Context } from '@deepseek-ai/cordis'
import { ManagedFileSystem } from '../shared/file-storage/materialized.js'
import type {} from './index.js'

export default class S3FileSystem extends ManagedFileSystem {
  static inject = ['fileStorageS3','sandboxPolicy']
  constructor(ctx: Context) {
    const store=ctx.fileStorageS3
    super(ctx,store,{provider:'s3',workspaceRoot:store.workspaceRoot,stateDirectory:store.stateDirectory,workspaceId:store.workspaceId,syncIntervalMs:store.syncIntervalMs,maxSyncFileBytes:store.maxSyncFileBytes,maxSyncEntries:store.maxSyncEntries})
  }
}
