import type { Context } from '@deepseek-ai/cordis'
import { ManagedFileSystem } from '../shared/file-storage/materialized.js'
import type {} from './index.js'
export default class PostgresFileSystem extends ManagedFileSystem {
  static inject = ['fileStoragePostgres','sandboxPolicy']
  constructor(ctx: Context) {
    const store=ctx.fileStoragePostgres
    super(ctx,store,{provider:'postgres',workspaceRoot:store.workspaceRoot,stateDirectory:store.stateDirectory,workspaceId:store.workspaceId,syncIntervalMs:store.syncIntervalMs,maxSyncFileBytes:store.maxSyncFileBytes,maxSyncEntries:store.maxSyncEntries})
  }
}
