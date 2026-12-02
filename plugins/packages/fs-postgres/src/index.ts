import { createHash, randomUUID } from 'node:crypto'
import { isAbsolute } from 'node:path'
import pg from 'pg'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { isPostgresDisconnect, PostgresRecoveryError, postgresRecoveryCode, retryPostgresRead, runPostgresWrite } from './internal/postgres-recovery.js'
import { StoreError, validateKey, validatePrefix, validateRange, validateMaxBytes } from '../shared/file-storage/store.js'
import type { BinaryFileStore, FileMetadata, FileContent, PutCondition } from '../shared/file-storage/store.js'
import { LazyFileStore } from '../shared/file-storage/lazy.js'
import type { WorkspaceStorageOptions } from '../shared/file-storage/lazy.js'

/** One-time gate for the first physical connection, owned by the Cordis plugin. */
export interface FileSetup {
  readonly signal: AbortSignal
  authorize(): Promise<void>
}

const SCHEMA_IDENTIFIER = /^[a-z_][a-z0-9_-]{0,62}$/
const ENV_CONNECTION_REF = 'DSH_FILES_POSTGRES_URL'
const MAX_CONNECTIONS = 5
const CONNECTION_TIMEOUT_MS = 10_000
const STATEMENT_TIMEOUT_MS = 30_000
const IDLE_TIMEOUT_MS = 10_000

/** node-postgres otherwise gives duplicate connection-string options precedence over configured values. */
export function withoutDsnTimeoutOverrides(connectionString: string): string {
  const url = new URL(connectionString)
  const timeouts = ['connectionTimeoutMillis', 'statement_timeout', 'query_timeout']
  if (!timeouts.some(name => url.searchParams.has(name))) return connectionString
  for (const name of timeouts) url.searchParams.delete(name)
  return url.href
}

export interface PostgresFileStoreOptions {
  connectionString: string; schema: string; namespace: string
  maxConnections?: number; maxFileBytes?: number; connectionTimeoutMs?: number; statementTimeoutMs?: number; idleTimeoutMs?: number
}

/** Atomic binary objects, separate from the application's PostgreSQL persistence tables. */
export class PostgresFileStore implements BinaryFileStore {
  readonly ready: Promise<void>
  readonly namespace: string
  private readonly pool: pg.Pool
  private readonly table: string
  private readonly maxFileBytes: number
  private closing?: Promise<void>
  constructor(readonly options: PostgresFileStoreOptions, setup?: FileSetup) {
    if (!SCHEMA_IDENTIFIER.test(options.schema) || !/^[a-zA-Z0-9_-]{1,128}$/.test(options.namespace)) throw new Error('Invalid PostgreSQL file schema or namespace.')
    try { if (!['postgres:', 'postgresql:'].includes(new URL(options.connectionString).protocol)) throw new Error() }
    catch { throw new Error('Configure a valid PostgreSQL connection credential.') }
    this.namespace = options.namespace
    this.maxFileBytes = options.maxFileBytes ?? 256 * 1024 * 1024
    validateMaxBytes(this.maxFileBytes)
    if (this.maxFileBytes > 512 * 1024 * 1024) throw new Error('PostgreSQL file limit must be at most 512 MiB.')
    this.table = `"${options.schema}"."fs_postgres_objects"`
    const connectTimeout = options.connectionTimeoutMs ?? CONNECTION_TIMEOUT_MS
    const statementTimeout = options.statementTimeoutMs ?? STATEMENT_TIMEOUT_MS
    this.pool = new pg.Pool({
      connectionString: withoutDsnTimeoutOverrides(options.connectionString),
      max: options.maxConnections ?? MAX_CONNECTIONS,
      connectionTimeoutMillis: connectTimeout,
      statement_timeout: statementTimeout,
      // Bound a silently broken socket after allowing PostgreSQL to enforce its own deadline.
      query_timeout: statementTimeout + connectTimeout,
      keepAlive: true,
      idleTimeoutMillis: options.idleTimeoutMs ?? IDLE_TIMEOUT_MS,
    })
    this.pool.on('error', () => {})
    this.ready = this.initialize(setup)
  }
  private async withClient<T>(operation: (client: pg.PoolClient) => Promise<T>, discardOnFailure = false): Promise<T> {
    let client: pg.PoolClient
    try { client = await this.pool.connect() }
    catch (error) {
      if (isPostgresDisconnect(error)) throw new PostgresRecoveryError('DATABASE_UNAVAILABLE', { cause: error })
      throw error
    }
    let discard = false
    const disconnected = () => { discard = true }
    client.on('error', disconnected)
    try { return await operation(client) }
    catch (error) {
      discard ||= discardOnFailure || isPostgresDisconnect(error) || postgresRecoveryCode(error) === 'WRITE_OUTCOME_UNKNOWN'
      throw error
    } finally {
      client.removeListener('error', disconnected)
      client.release(discard)
    }
  }
  private initialize(setup?: FileSetup): Promise<void> {
    const schema = `"${this.options.schema}"`, meta = `${schema}."fs_postgres_meta"`
    return this.withClient(async client => {
      try {
        await client.query('BEGIN')
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`dsh.fs-postgres:${this.options.schema}`])
        // A tenant may use an administrator-provisioned schema without database-wide CREATE privileges.
        const schemaExists = await client.query('SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname=$1', [this.options.schema])
        await setup?.authorize()
        if (!schemaExists.rowCount) await client.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`)
        const existing = await client.query('SELECT tablename FROM pg_catalog.pg_tables WHERE schemaname=$1 AND tablename=ANY($2::text[])', [this.options.schema, ['fs_postgres_meta', 'fs_postgres_objects']])
        if (existing.rows.length && !existing.rows.some(row => row.tablename === 'fs_postgres_meta')) throw new Error('Existing file tables have no ownership metadata; refusing to claim them.')
        await client.query(`CREATE TABLE IF NOT EXISTS ${meta} (application text PRIMARY KEY, version integer NOT NULL)`)
        const marker = await client.query(`SELECT application, version FROM ${meta}`)
        if (marker.rows.length && (marker.rows.length !== 1 || marker.rows[0].application !== '@dsh-workspace/fs-postgres' || marker.rows[0].version !== 1)) throw new Error('Unsupported PostgreSQL file schema ownership or version.')
        if (!marker.rows.length) {
          if (existing.rows.some(row => row.tablename === 'fs_postgres_objects')) throw new Error('File table exists without a valid ownership marker.')
          await client.query(`INSERT INTO ${meta} VALUES ($1, 1)`, ['@dsh-workspace/fs-postgres'])
        }
        await client.query(`CREATE TABLE IF NOT EXISTS ${this.table} (namespace text NOT NULL, path text NOT NULL, version uuid NOT NULL, content bytea NOT NULL, PRIMARY KEY(namespace,path))`)
        await setup?.authorize()
        await runPostgresWrite(() => client.query('COMMIT'))
      } catch (error) {
        if (isPostgresDisconnect(error)) throw new PostgresRecoveryError('DATABASE_UNAVAILABLE', { cause: error })
        if (postgresRecoveryCode(error) !== 'WRITE_OUTCOME_UNKNOWN') await client.query('ROLLBACK').catch(() => {})
        throw error
      }
    }, true)
  }

  private async run<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    signal?.throwIfAborted()
    await this.ready
    if (this.closing) throw new StoreError('PostgreSQL file store is closing.', 'IO_ERROR')
    signal?.throwIfAborted()
    return fn()
  }
  private read<T>(operation: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    return retryPostgresRead(() => this.run(operation, signal), signal)
  }
  private write<T>(operation: (client: pg.PoolClient) => Promise<T>, signal?: AbortSignal): Promise<T> {
    return this.run(() => this.withClient(client => {
      signal?.throwIfAborted()
      return runPostgresWrite(() => operation(client))
    }), signal)
  }
  private metadata(row: { path: string; version: string; size: number }): FileMetadata { return { key: row.path, version: row.version, size: Number(row.size) } }
  async head(key: string, signal?: AbortSignal): Promise<FileMetadata | undefined> {
    validateKey(key)
    return this.read(async () => {
      const result = await this.pool.query(`SELECT path,version,octet_length(content) AS size FROM ${this.table} WHERE namespace=$1 AND path=$2`, [this.namespace,key])
      return result.rows[0] && this.metadata(result.rows[0])
    }, signal)
  }
  async get(key: string, maxBytes: number, signal?: AbortSignal): Promise<FileContent | undefined> {
    validateKey(key); validateMaxBytes(maxBytes)
    return this.read(async () => {
      const result = await this.pool.query(`SELECT path,version,octet_length(content) AS size,CASE WHEN octet_length(content)<=$3 THEN content END AS content FROM ${this.table} WHERE namespace=$1 AND path=$2`, [this.namespace,key,Math.min(maxBytes,1073741823)])
      const row = result.rows[0]
      if (!row) return undefined
      if (row.content === null) throw new StoreError('File exceeds the requested byte limit.', 'TOO_LARGE')
      return { ...this.metadata(row), bytes: new Uint8Array(row.content) }
    }, signal)
  }
  async readRange(key: string, range: { offset: number; length: number }, signal?: AbortSignal): Promise<Uint8Array | undefined> {
    validateKey(key); validateRange(range)
    return this.read(async () => {
      // Offset beyond the maximum possible bytea is empty, without integer overflow in SQL.
      const result = range.offset >= 1073741824
        ? await this.pool.query(`SELECT ''::bytea AS content FROM ${this.table} WHERE namespace=$1 AND path=$2`, [this.namespace,key])
        : await this.pool.query(`SELECT substring(content FROM $3 FOR $4) AS content FROM ${this.table} WHERE namespace=$1 AND path=$2`, [this.namespace,key,range.offset+1,Math.min(range.length,1073741823)])
      return result.rows[0] && new Uint8Array(result.rows[0].content)
    }, signal)
  }
  async list(prefix: string, signal?: AbortSignal): Promise<FileMetadata[]> {
    validatePrefix(prefix)
    return this.read(async () => {
      // Literal prefix range uses the primary key; SQL wildcard characters remain ordinary path bytes.
      const result = await this.pool.query(`SELECT path,version,octet_length(content) AS size FROM ${this.table} WHERE namespace=$1 AND path >= $2 AND starts_with(path,$2) ORDER BY path COLLATE "C"`, [this.namespace,prefix])
      return result.rows.map(row => this.metadata(row))
    }, signal)
  }
  async put(key: string, bytes: Uint8Array, condition?: PutCondition, signal?: AbortSignal): Promise<FileMetadata> {
    validateKey(key)
    if (bytes.byteLength > this.maxFileBytes) throw new StoreError('File exceeds the PostgreSQL file limit.', 'TOO_LARGE')
    const content = Buffer.from(bytes), version = randomUUID()
    return this.write(async client => {
      let result
      if (condition && 'version' in condition) {
        if (!/^[0-9a-f-]{36}$/.test(condition.version)) throw new StoreError('File version is stale.', 'CONFLICT')
        result = await client.query(`UPDATE ${this.table} SET version=$3,content=$4 WHERE namespace=$1 AND path=$2 AND version::text=$5 RETURNING path,version,octet_length(content) AS size`, [this.namespace,key,version,content,condition.version])
      } else {
        const conflict = condition ? 'DO NOTHING' : 'DO UPDATE SET version=EXCLUDED.version,content=EXCLUDED.content'
        result = await client.query(`INSERT INTO ${this.table} (namespace,path,version,content) VALUES ($1,$2,$3,$4) ON CONFLICT(namespace,path) ${conflict} RETURNING path,version,octet_length(content) AS size`, [this.namespace,key,version,content])
      }
      if (!result.rows[0]) throw new StoreError('File version is stale or creation conflicts.', 'CONFLICT')
      return this.metadata(result.rows[0])
    }, signal)
  }
  async delete(key: string, version: string, signal?: AbortSignal): Promise<void> {
    validateKey(key)
    return this.write(async client => {
      const result = await client.query(`DELETE FROM ${this.table} WHERE namespace=$1 AND path=$2 AND version::text=$3 RETURNING path`, [this.namespace,key,version])
      if (!result.rowCount) throw new StoreError('File version is stale or missing.', 'CONFLICT')
    }, signal)
  }
  close(): Promise<void> { return this.closing ??= this.ready.catch(() => {}).then(() => this.pool.end()) }
}

declare module '@deepseek-ai/cordis' {
  interface Context { fileStoragePostgres: LazyFileStore & { readonly attachmentScope?: string } }
}
export const name = 'file-storage-postgres'
export const inject = ['credentials']
export interface Config extends WorkspaceStorageOptions {
  connectionRef: string; schema: string; namespace: string
  useEnvironment?: boolean
  maxConnections: number; maxFileBytes: number; connectionTimeoutMs: number; statementTimeoutMs: number; idleTimeoutMs: number
}
export const Config: z<Config> = z.object({
  connectionRef: z.string().pattern(/^[A-Za-z_][A-Za-z0-9_]*$/).default('DSH_POSTGRES_URL'),
  useEnvironment: z.boolean(),
  schema: z.string().pattern(SCHEMA_IDENTIFIER).default('dsh'),
  namespace: z.string().pattern(/^[a-zA-Z0-9_-]{1,128}$/).required(),
  maxConnections: z.natural().min(1).max(100).default(MAX_CONNECTIONS),
  connectionTimeoutMs: z.natural().min(1).max(300_000).default(CONNECTION_TIMEOUT_MS),
  statementTimeoutMs: z.natural().min(1).max(300_000).default(STATEMENT_TIMEOUT_MS),
  idleTimeoutMs: z.natural().max(2_147_483_647).default(IDLE_TIMEOUT_MS),
  maxFileBytes: z.natural().min(1).max(512*1024*1024).default(256*1024*1024),
  workspaceRoot: z.string(),
  workspaceId: z.string().pattern(/^[A-Za-z0-9_-]{1,128}$/).default('workspace'),
  syncIntervalMs: z.natural().min(100).default(2000),
  maxSyncFileBytes: z.natural().min(1).default(268435456),
  maxSyncEntries: z.natural().min(1).default(10000),
})
export async function apply(ctx: Context, config: Config): Promise<void> {
  const fromEnvironment = config.connectionRef === ENV_CONNECTION_REF ? process.env[ENV_CONNECTION_REF]?.trim() : undefined
  if (config.useEnvironment && !fromEnvironment) throw new Error(`Set ${ENV_CONNECTION_REF} to enable PostgreSQL file storage.`)
  if (fromEnvironment) {
    const url = URL.parse(fromEnvironment)
    if (!url || !['postgres:', 'postgresql:'].includes(url.protocol) || url.pathname.length < 2) {
      throw new Error(`Configure a valid PostgreSQL connection URL in ${ENV_CONNECTION_REF}.`)
    }
    if (!isAbsolute(config.workspaceRoot ?? '')) throw new Error('DSH_FILES_POSTGRES_WORKSPACE_ROOT must be an absolute path.')
  }
  const store = new LazyFileStore('postgres', config.namespace, config, async () => {
    const connectionString = fromEnvironment || (await ctx.credentials.resolve(credentialRef(config.connectionRef)))?.value
    if (!connectionString) throw new Error(`Configure ${config.connectionRef} before enabling PostgreSQL file storage.`)
    return new PostgresFileStore({ ...config, connectionString })
  })
  ctx.effect(() => () => store.close(), 'file-storage-postgres.connections')
  if (fromEnvironment) await store.ready
  const attachmentScope = createHash('sha256')
    .update(JSON.stringify([config.connectionRef, config.schema, config.namespace, store.workspaceRoot]))
    .digest('hex')
  ctx.provide('fileStoragePostgres', Object.assign(store, { attachmentScope }))
}
