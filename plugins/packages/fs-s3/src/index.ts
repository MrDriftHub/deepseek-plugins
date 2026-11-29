/** Independent S3 file-store provider with startup environment and managed credential modes. */
import { createHash } from 'node:crypto'
import { isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { S3FileStore } from './store.js'
import { LazyFileStore } from '../shared/file-storage/lazy.js'
import type { WorkspaceStorageOptions } from '../shared/file-storage/lazy.js'

export { S3FileStore } from './store.js'
export type { S3FileStoreOptions } from './store.js'

declare module '@deepseek-ai/cordis' {
  interface Context { fileStorageS3: LazyFileStore & { readonly attachmentScope?: string } }
}

export const name = 'file-storage-s3'
export const inject = ['credentials']
export interface Config extends WorkspaceStorageOptions {
  fromEnvironment?: boolean
  endpoint?: string
  region: string
  bucket: string
  prefix: string
  namespace: string
  forcePathStyle: boolean
  accessKeyRef: string
  secretKeyRef: string
  sessionTokenRef?: string
}
const REFERENCE = /^[A-Za-z_][A-Za-z0-9_]*$/
export const Config: z<Config> = z.object({
  fromEnvironment: z.boolean(),
  endpoint: z.string().pattern(/^https?:\/\//),
  region: z.string().default('us-east-1'),
  bucket: z.string().required(),
  prefix: z.string().required(),
  namespace: z.string().pattern(/^[A-Za-z0-9_-]{1,128}$/).required(),
  forcePathStyle: z.boolean().default(true),
  accessKeyRef: z.string().pattern(REFERENCE).default('DSH_S3_ACCESS_KEY_ID'),
  secretKeyRef: z.string().pattern(REFERENCE).default('DSH_S3_SECRET_ACCESS_KEY'),
  sessionTokenRef: z.string().pattern(REFERENCE),
  workspaceRoot: z.string(),
  workspaceId: z.string().pattern(/^[A-Za-z0-9_-]{1,128}$/).default('workspace'),
  syncIntervalMs: z.natural().min(100).default(2000),
  maxSyncFileBytes: z.natural().min(1).default(268435456),
  maxSyncEntries: z.natural().min(1).default(10000),
})

function requiredEnvironment(name: string): string {
  const value = process.env[name]
  if (!value?.trim()) throw new Error(`Set ${name} when the S3 file provider is selected.`)
  return value
}

export async function apply(ctx: Context, config: Config): Promise<void> {
  if (config.endpoint) {
    const endpoint = URL.parse(config.endpoint)
    if (!endpoint || !['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
      throw new TypeError('Configure a valid HTTP or HTTPS S3 endpoint without credentials, a query or a fragment.')
    }
  }
  if (config.fromEnvironment) {
    if (!isAbsolute(config.workspaceRoot ?? '')) {
      throw new Error('DSH_FILES_S3_WORKSPACE_ROOT must be an absolute path.')
    }
    const accessKeyId = requiredEnvironment('DSH_FILES_S3_ACCESS_KEY_ID')
    const secretAccessKey = requiredEnvironment('DSH_FILES_S3_SECRET_ACCESS_KEY')
    const sessionToken = process.env.DSH_FILES_S3_SESSION_TOKEN?.trim() || undefined
    const store = new LazyFileStore('s3', config.namespace, config, () => {
      const signal = AbortSignal.timeout(20_000)
      return new S3FileStore({ ...config, credentials: { accessKeyId, secretAccessKey, sessionToken } }, {
        signal,
        async authorize() { signal.throwIfAborted() },
      })
    })
    ctx.effect(() => () => store.close(), 'file-storage-s3.connections')
    await store.ready
    const prefix = config.prefix.replace(/\/$/, '')
    const attachmentScope = createHash('sha256').update(JSON.stringify([
      config.endpoint ?? null, config.region, config.bucket, prefix, config.namespace,
    ])).digest('hex')
    ctx.provide('fileStorageS3', Object.assign(store, { attachmentScope }))
    return
  }
  const accessRef = credentialRef(config.accessKeyRef)
  const secretRef = credentialRef(config.secretKeyRef)
  const tokenRef = config.sessionTokenRef ? credentialRef(config.sessionTokenRef) : undefined
  // The pinned SDK otherwise memoizes credentials without an expiration forever.
  // DSH owns credential lookup, so preserve this per-request provider directly.
  const credentials = Object.assign(async () => {
    const [access, secret, token] = await Promise.all([
      ctx.credentials.resolve(accessRef), ctx.credentials.resolve(secretRef),
      tokenRef ? ctx.credentials.resolve(tokenRef) : undefined,
    ])
    if (!access || !secret || (tokenRef && !token)) {
      throw new Error('Configure the S3 credential references before enabling S3 file storage.')
    }
    return { accessKeyId: access.value, secretAccessKey: secret.value, ...token ? { sessionToken: token.value } : {} }
  }, { memoized: true })
  const store = new LazyFileStore('s3',config.namespace,config,()=>new S3FileStore({ ...config, credentials }))
  ctx.effect(() => () => store.close(), 'file-storage-s3.connections')
  ctx.provide('fileStorageS3', store)
}
