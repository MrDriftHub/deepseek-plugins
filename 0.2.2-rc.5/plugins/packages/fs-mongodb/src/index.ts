import type { Context } from '@deepseek-ai/cordis'
import { createHash } from 'node:crypto'
import { isAbsolute } from 'node:path'
import z from '@deepseek-ai/schemastery'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { MongoFileStore, DEFAULT_MONGO_OPTIONS } from './store.js'
import { LazyFileStore } from '../shared/file-storage/lazy.js'
import type { WorkspaceStorageOptions } from '../shared/file-storage/lazy.js'

export const name = 'file-storage-mongodb'
export const inject = ['credentials']
const ENV_CONNECTION_REF = 'DSH_FILES_MONGODB_URL'

declare module '@deepseek-ai/cordis' {
  interface Context { fileStorageMongoDB: LazyFileStore & { attachmentScope?: string } }
}

export interface Config extends WorkspaceStorageOptions {
  connectionRef: string
  database: string
  namespace: string
  collectionPrefix: string
  tlsCAFile?: string
  maxPoolSize: number
  connectTimeoutMs: number
  operationTimeoutMs: number
  maxFileBytes: number
  chunkSizeBytes: number
  maxPublicationAttempts: number
}

export const Config: z<Config> = z.object({
  connectionRef: z.string().pattern(/^[A-Za-z_][A-Za-z0-9_]*$/).default('DSH_MONGODB_URL'),
  database: z.string().pattern(/^[A-Za-z0-9_-]{1,63}$/).default(DEFAULT_MONGO_OPTIONS.database),
  namespace: z.string().pattern(/^[A-Za-z0-9_-]{1,128}$/).required(),
  collectionPrefix: z.string().pattern(/^[a-z][a-z0-9_]{0,47}$/).default(DEFAULT_MONGO_OPTIONS.collectionPrefix),
  tlsCAFile: z.string(),
  maxPoolSize: z.natural().min(1).max(100).default(DEFAULT_MONGO_OPTIONS.maxPoolSize),
  connectTimeoutMs: z.natural().min(1).max(300000).default(DEFAULT_MONGO_OPTIONS.connectTimeoutMs),
  operationTimeoutMs: z.natural().min(1).max(3600000).default(DEFAULT_MONGO_OPTIONS.operationTimeoutMs),
  maxFileBytes: z.natural().min(1).default(DEFAULT_MONGO_OPTIONS.maxFileBytes),
  chunkSizeBytes: z.natural().min(16384).max(4194304).default(DEFAULT_MONGO_OPTIONS.chunkSizeBytes),
  maxPublicationAttempts: z.natural().min(1).max(100).default(DEFAULT_MONGO_OPTIONS.maxPublicationAttempts),
  workspaceRoot: z.string(),
  workspaceId: z.string().pattern(/^[A-Za-z0-9_-]{1,128}$/).default('workspace'),
  syncIntervalMs: z.natural().min(100).default(2000),
  maxSyncFileBytes: z.natural().min(1).default(268435456),
  maxSyncEntries: z.natural().min(1).default(10000),
})

/** Mount the binary store independently; enabling /fs selects the virtual filesystem adapter. */
export async function apply(ctx: Context, config: Config): Promise<void> {
  const fromEnvironment = config.connectionRef === ENV_CONNECTION_REF
  const environmentUri = fromEnvironment ? process.env[ENV_CONNECTION_REF]?.trim() : undefined
  if (fromEnvironment) {
    if (!environmentUri) throw new Error(`Set ${ENV_CONNECTION_REF} to enable MongoDB file storage.`)
    if (config.workspaceRoot !== undefined && !isAbsolute(config.workspaceRoot)) {
      throw new Error('DSH_FILES_MONGODB_WORKSPACE_ROOT must be an absolute path.')
    }
  }
  const store = new LazyFileStore('mongodb', config.namespace, config, async () => {
    const uri = environmentUri || (await ctx.credentials.resolve(credentialRef(config.connectionRef)))?.value
    if (!uri) throw new Error(`Configure credential ${config.connectionRef} before enabling MongoDB file storage.`)
    return new MongoFileStore({ ...config, uri })
  })
  ctx.effect(() => () => store.close(), 'file-storage-mongodb.connection')
  if (!fromEnvironment) {
    ctx.provide('fileStorageMongoDB', store)
    return
  }
  try {
    await store.ready
  } catch {
    throw new Error(`MongoDB file storage could not start from ${ENV_CONNECTION_REF}. Check the URI, TLS settings and permissions for the selected database.`)
  }

  const attachmentScope = createHash('sha256')
    .update(JSON.stringify([config.database, config.collectionPrefix, config.namespace, store.workspaceRoot]))
    .digest('hex')
  ctx.provide('fileStorageMongoDB', Object.assign(store, { attachmentScope }))
}
