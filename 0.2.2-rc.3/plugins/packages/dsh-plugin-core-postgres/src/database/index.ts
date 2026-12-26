import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { reportReadRecovery } from './recovery-events.js'
import type { ReadRecovery } from './postgres-recovery.js'
import { DatabaseError } from './errors.js'
import { isPostgresDisconnect, PostgresRecoveryError, retryPostgresRead } from './postgres-recovery.js'
import pg from 'pg'
import type { ClientConfig, Pool } from 'pg'

const { Client, Pool: PgPool } = pg
const SCHEMA_IDENTIFIER = /^[a-z_][a-z0-9_-]{0,62}$/
const TABLE_IDENTIFIER = /^[a-z_][a-z0-9_]{0,62}$/
const NAMESPACE = /^[A-Za-z0-9_-]{1,128}$/
const APPLICATION = '@dsh-workspace/persistence-postgres'
const ENV_CONNECTION_REF = 'DSH_PERSISTENCE_POSTGRES_URL'
const DEFAULT_IDLE_TIMEOUT_MS = 30_000
const MAX_IDLE_TIMEOUT_MS = 2_147_483_647

export interface DatabaseOptions {
  connectionString: string
  schema: string
  namespace: string
  maxConnections?: number
  maxSessionConnections?: number
  connectionTimeoutMs?: number
  statementTimeoutMs?: number
  idleTimeoutMs?: number
}

interface NamespaceOwner {
  client: pg.Client
  pid: number
  started: string
}

const namespaceLock = `
  lock.locktype = 'advisory' AND lock.granted AND lock.mode = 'ExclusiveLock'
    AND lock.database = (SELECT oid FROM pg_catalog.pg_database WHERE datname = current_database())
    AND lock.objsubid = 1
    AND lock.classid = ((hashtextextended($1, 0) >> 32) & 4294967295)::oid
    AND lock.objid = (hashtextextended($1, 0) & 4294967295)::oid`

/** The exclusive transaction guard makes ownership handoffs wait for previously admitted writes. */
export async function lockNamespace(client: pg.Client, key: string, previous?: Pick<NamespaceOwner, 'pid' | 'started'>): Promise<boolean> {
  await client.query('BEGIN')
  try {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 1))', [key])
    const result = await client.query<{ acquired: boolean }>('SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS acquired', [key])
    const acquired = result.rows[0]?.acquired === true
    if (!acquired && previous) {
      const { rows } = await client.query<{ competing: boolean }>(
        `SELECT EXISTS (
          SELECT 1 FROM pg_catalog.pg_locks AS lock
          LEFT JOIN pg_catalog.pg_stat_activity AS owner ON owner.pid = lock.pid
          WHERE ${namespaceLock} AND (owner.pid, owner.backend_start) IS DISTINCT FROM ($2::integer, $3::timestamptz)
        ) AS competing`,
        [key, previous.pid, previous.started],
      )
      if (!rows[0]?.competing) throw new PostgresRecoveryError('DATABASE_UNAVAILABLE')
    }
    await client.query('COMMIT')
    return acquired
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  }
}

/** One Host's PostgreSQL connections. Each namespace admits one live Host. */
export class PostgresDatabase {
  readonly schema: string
  readonly namespace: string
  readonly ready: Promise<void>
  private queryPool?: Pool
  private readonly connection: ClientConfig
  private readonly namespaceKey: string
  private readonly writers = new Set<pg.Client>()
  private readonly checkedOut = new Set<pg.Client>()
  private readonly clientOwners = new WeakMap<pg.Client, NamespaceOwner>()
  private owner?: NamespaceOwner
  private previousOwner?: Pick<NamespaceOwner, 'pid' | 'started'>
  private retired?: Promise<void>
  private recovering?: Promise<void>
  private closing?: Promise<void>
  private stopped = false
  private ownershipLost = false
  private readonly drains = new Set<() => Promise<void>>()
  private readonly failureListeners = new Set<() => void>()

  constructor(private readonly options: DatabaseOptions, private readonly onRecovery?: (retry: ReadRecovery) => void) {
    if (!SCHEMA_IDENTIFIER.test(options.schema)) throw new TypeError('Invalid PostgreSQL schema name.')
    if (!NAMESPACE.test(options.namespace)) throw new TypeError('Invalid PostgreSQL persistence namespace.')
    let address: URL
    try { address = new URL(options.connectionString) } catch { throw new TypeError('A valid PostgreSQL connection URI is required.') }
    if (!['postgres:', 'postgresql:'].includes(address.protocol)) throw new TypeError('A PostgreSQL connection URI is required.')
    this.schema = options.schema
    this.namespace = options.namespace
    this.namespaceKey = JSON.stringify([APPLICATION, 'namespace', this.schema, this.namespace])
    const statementTimeout = options.statementTimeoutMs ?? 30000
    this.connection = {
      connectionString: options.connectionString,
      connectionTimeoutMillis: options.connectionTimeoutMs ?? 10000,
      statement_timeout: statementTimeout,
      // A client deadline also covers a silent network failure that never delivers the server timeout.
      query_timeout: statementTimeout + 1000,
      application_name: `dsh-persistence-${this.namespace}`,
      keepAlive: true,
    }
    this.ready = this.initialize()
    void this.ready.catch(() => {})
  }

  get pool(): Pool {
    this.assertActive()
    if (!this.queryPool) throw new Error('PostgreSQL persistence has not finished initializing.')
    return this.queryPool
  }

  assertActive(): void {
    if (this.stopped || this.ownershipLost) throw new DatabaseError('OWNERSHIP_LOST')
    if (!this.owner) {
      if (this.retired && !this.closing) void this.recover().catch(() => {})
      throw new PostgresRecoveryError('DATABASE_UNAVAILABLE')
    }
  }

  async ownedPool(): Promise<Pool> {
    await this.ready
    if (!this.owner && !this.stopped && !this.ownershipLost && !this.closing) await this.recover()
    return this.pool
  }

  read<T>(operation: (pool: Pool) => Promise<T>, signal?: AbortSignal, options?: { monitor?: boolean }): Promise<T> {
    return retryPostgresRead(async () => operation(await this.ownedPool()), signal,
      options?.monitor === false ? undefined : this.onRecovery)
  }

  /** Verify this epoch's owner after taking the shared guard, before executing the mutation. */
  async guardWrite(client: pg.Client): Promise<void> {
    const owner = this.clientOwners.get(client)
    if (!owner || this.owner !== owner || this.stopped) throw new PostgresRecoveryError('DATABASE_UNAVAILABLE')
    await client.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1, 1))', [this.namespaceKey])
    const result = await client.query<{ held: boolean }>(
      `SELECT EXISTS (
        SELECT 1 FROM pg_catalog.pg_locks AS lock
        JOIN pg_catalog.pg_stat_activity AS owner ON owner.pid = lock.pid
        WHERE ${namespaceLock} AND owner.pid = $2 AND owner.backend_start = $3::timestamptz
      ) AS held`,
      [this.namespaceKey, owner.pid, owner.started],
    )
    if (!result.rows[0]?.held) this.disconnect(owner)
    if (this.owner !== owner) throw new PostgresRecoveryError('DATABASE_UNAVAILABLE')
  }

  /** A single, non-replayed transaction under this namespace's current write lease. */
  async transaction<T>(run: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    const client = await (await this.ownedPool()).connect()
    let failed = false
    let committing = false
    const onError = () => { failed = true }
    client.on('error', onError)
    try {
      await client.query('BEGIN')
      await this.guardWrite(client)
      const result = await run(client)
      committing = true
      const outcome = await client.query('COMMIT')
      if (outcome.command !== 'COMMIT') throw new Error('Transaction was rolled back')
      return result
    } catch (cause) {
      failed ||= isPostgresDisconnect(cause)
      const unknown = committing && failed
      try { await client.query('ROLLBACK') } catch { failed = true }
      if (unknown) throw new PostgresRecoveryError('WRITE_OUTCOME_UNKNOWN', { cause })
      throw cause
    } finally {
      client.off('error', onError)
      client.release(failed)
    }
  }

  table(name: string): string {
    if (!TABLE_IDENTIFIER.test(name)) throw new TypeError('Invalid PostgreSQL table name.')
    return `"${this.schema}"."${name}"`
  }

  private async initialize(): Promise<void> {
    try { await this.connectOwner(true) }
    catch (error) {
      if (isPostgresDisconnect(error)) throw new PostgresRecoveryError('DATABASE_UNAVAILABLE', { cause: error })
      throw error
    }
  }

  private async connectOwner(initialize: boolean): Promise<void> {
    const client = new Client(this.connection)
    let connected = true
    let identity: NamespaceOwner | undefined
    const disconnected = () => {
      connected = false
      if (identity) this.disconnect(identity)
    }
    client.on('error', disconnected)
    client.on('end', disconnected)
    try {
      await client.connect()
      if (!await lockNamespace(client, this.namespaceKey, this.previousOwner)) {
        if (!initialize) throw new DatabaseError('OWNERSHIP_LOST')
        throw new Error('This PostgreSQL namespace is already in use by another Host. Use a different namespace or stop that Host first.')
      }
      if (initialize) await this.initializeSchema(client)
      else await this.verifySchema(client)
      const { rows } = await client.query<{ pid: number; started: string }>(
        'SELECT pg_backend_pid() AS pid, backend_start::text AS started FROM pg_catalog.pg_stat_activity WHERE pid = pg_backend_pid()',
      )
      if (!connected || !rows[0] || this.stopped || this.closing && !initialize) throw new PostgresRecoveryError('DATABASE_UNAVAILABLE')
      const epoch = { client, ...rows[0] }
      identity = epoch
      this.queryPool = new PgPool({
        ...this.connection,
        max: this.options.maxConnections ?? 10,
        idleTimeoutMillis: this.options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS,
      })
      this.queryPool.on('error', () => { /* pg drops a bad idle client. */ })
      this.queryPool.on('acquire', client => {
        this.checkedOut.add(client)
        this.clientOwners.set(client, epoch)
      })
      this.queryPool.on('release', (_error, client) => { this.checkedOut.delete(client) })
      this.owner = epoch
      this.previousOwner = undefined
    } catch (error) {
      await client.end().catch(() => {})
      throw error
    }
  }

  private async initializeSchema(owner: pg.Client): Promise<void> {
    await owner.query('BEGIN')
    try {
      // Serialize first-time schema creation across storage providers in this database.
      await owner.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`dsh:schema:${this.schema}`])
      // Pre-provisioned tenant roles own their schema but intentionally cannot create database schemas.
      const schemaExists = await owner.query('SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname=$1', [this.schema])
      if (!schemaExists.rowCount) await owner.query(`CREATE SCHEMA IF NOT EXISTS "${this.schema}"`)
      const exists = await owner.query('SELECT to_regclass($1) IS NOT NULL AS present', [this.table('_dsh_persistence_meta')])
      if (!exists.rows[0]?.present) {
        const collisions = await owner.query(`SELECT tablename FROM pg_catalog.pg_tables WHERE schemaname=$1 AND tablename=ANY($2::text[])`, [this.schema, ['kv_units','kv_records','kv_globals','sessions','session_events','session_purges']])
        if (collisions.rowCount) throw new Error('The schema already contains unrecognized persistence tables; choose an empty schema.')
      }
      await owner.query(`CREATE TABLE IF NOT EXISTS ${this.table('_dsh_persistence_meta')} (key TEXT PRIMARY KEY, value TEXT NOT NULL)`)
      await owner.query(`INSERT INTO ${this.table('_dsh_persistence_meta')} (key,value) VALUES ('application',$1),('version','1') ON CONFLICT DO NOTHING`, [APPLICATION])
      await this.verifySchema(owner)
      await owner.query('COMMIT')
    } catch (error) {
      await owner.query('ROLLBACK').catch(() => {})
      throw error
    }
  }

  private async verifySchema(client: pg.Client): Promise<void> {
    const metadata = await client.query(`SELECT key,value FROM ${this.table('_dsh_persistence_meta')}`)
    const values = Object.fromEntries(metadata.rows.map(row => [row.key, row.value]))
    if (values.application !== APPLICATION || values.version !== '1') throw new Error('Unsupported PostgreSQL persistence schema version.')
  }

  private disconnect(owner: NamespaceOwner): void {
    if (this.owner !== owner || this.stopped) return
    this.owner = undefined
    this.previousOwner = { pid: owner.pid, started: owner.started }
    const pool = this.queryPool
    this.queryPool = undefined
    const clients = [...this.checkedOut, ...this.writers, owner.client]
    this.retired = Promise.allSettled([...clients.map(client => client.end()), pool?.end()]).then(() => {})
    if (!this.closing) void this.recover().catch(() => {})
  }

  private recover(): Promise<void> {
    return this.recovering ??= (async () => {
      await this.retired
      if (this.closing || this.stopped) throw new PostgresRecoveryError('DATABASE_UNAVAILABLE')
      try { await this.connectOwner(false) }
      catch (error) {
        if (isPostgresDisconnect(error)) throw new PostgresRecoveryError('DATABASE_UNAVAILABLE', { cause: error })
        this.failOwnership()
        throw new DatabaseError('OWNERSHIP_LOST')
      }
    })().finally(() => { this.recovering = undefined })
  }

  /** Writers use separate connections so their advisory locks never starve ordinary queries. */
  async createSessionClient(): Promise<pg.Client> {
    await this.ownedPool()
    const owner = this.owner
    if (!owner) throw new PostgresRecoveryError('DATABASE_UNAVAILABLE')
    if (this.closing) throw new Error('PostgreSQL persistence is closing.')
    if (this.writers.size >= (this.options.maxSessionConnections ?? 32)) throw new Error('PostgreSQL session connection limit reached; close unused sessions or increase maxSessionConnections.')
    const client = new Client(this.connection)
    this.writers.add(client)
    client.on('error', () => {})
    client.once('end', () => { this.writers.delete(client) })
    try {
      await client.connect()
      if (this.owner !== owner || this.closing) throw new PostgresRecoveryError('DATABASE_UNAVAILABLE')
      this.clientOwners.set(client, owner)
      return client
    } catch (error) {
      this.writers.delete(client)
      await client.end().catch(() => {})
      if (isPostgresDisconnect(error)) throw new PostgresRecoveryError('DATABASE_UNAVAILABLE', { cause: error })
      throw error
    }
  }

  close(): Promise<void> {
    this.closing ??= this.dispose()
    return this.closing
  }

  registerDrain(drain: () => Promise<void>): () => void {
    if (this.closing) throw new Error('PostgreSQL persistence is closing.')
    this.drains.add(drain)
    return () => { this.drains.delete(drain) }
  }

  onFailure(listener: () => void): () => void {
    this.failureListeners.add(listener)
    return () => { this.failureListeners.delete(listener) }
  }

  private failOwnership(): void {
    if (this.stopped || this.ownershipLost) return
    this.ownershipLost = true
    for (const listener of this.failureListeners) listener()
  }

  private async dispose(): Promise<void> {
    await this.ready.catch(() => {})
    const drained = await Promise.allSettled([...this.drains].map(drain => drain()))
    this.stopped = true
    await this.recovering?.catch(() => {})
    await this.retired
    await Promise.allSettled([...this.writers].map(client => client.end()))
    await this.queryPool?.end()
    await this.owner?.client.end()
    const failures = drained.filter(result => result.status === 'rejected').map(result => result.reason)
    if (failures.length) throw new AggregateError(failures, 'PostgreSQL persistence could not drain all pending writes.')
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context { postgresPersistence: PostgresDatabase }
}

export const name = 'postgres-database'
export const inject = ['credentials']
export interface Config {
  connectionRef: string
  useEnvironment?: boolean
  schema: string
  namespace: string
  maxConnections: number
  maxSessionConnections: number
  connectionTimeoutMs: number
  statementTimeoutMs: number
  idleTimeoutMs: number
}
export const Config: z<Config> = z.object({
  connectionRef: z.string().pattern(/^[A-Za-z_][A-Za-z0-9_]*$/).default(ENV_CONNECTION_REF),
  useEnvironment: z.boolean(),
  schema: z.string().pattern(SCHEMA_IDENTIFIER).default('dsh'),
  namespace: z.string().pattern(NAMESPACE).required(),
  maxConnections: z.natural().min(1).max(100).default(10),
  maxSessionConnections: z.natural().min(1).max(200).default(32),
  connectionTimeoutMs: z.natural().min(1).max(300000).default(10000),
  statementTimeoutMs: z.natural().min(1).max(300000).default(30000),
  idleTimeoutMs: z.natural().max(MAX_IDLE_TIMEOUT_MS).default(DEFAULT_IDLE_TIMEOUT_MS),
})

export async function apply(ctx: Context, config: Config): Promise<void> {
  const fromEnvironment = config.connectionRef === ENV_CONNECTION_REF ? process.env[ENV_CONNECTION_REF]?.trim() : undefined
  if (config.useEnvironment && !fromEnvironment) throw new Error(`Set ${ENV_CONNECTION_REF} to enable PostgreSQL persistence.`)
  if (fromEnvironment) {
    const url = URL.parse(fromEnvironment)
    if (!url || !['postgres:', 'postgresql:'].includes(url.protocol) || url.pathname.length < 2) {
      throw new Error(`Configure a valid PostgreSQL connection URL in ${ENV_CONNECTION_REF}.`)
    }
  }
  const connectionString = fromEnvironment || (await ctx.credentials.resolve(credentialRef(config.connectionRef)))?.value
  if (!connectionString) throw new Error(`Configure the PostgreSQL connection in ${config.connectionRef} before enabling PostgreSQL persistence.`)
  const database = new PostgresDatabase({ ...config, connectionString }, retry => reportReadRecovery(ctx, retry))
  ctx.effect(() => () => database.close(), 'postgres-database.connections')
  ctx.effect(() => database.onFailure(() => { void ctx.fiber.dispose() }), 'postgres-database.ownership')
  await database.ready
  ctx.provide('postgresPersistence', database)
}
