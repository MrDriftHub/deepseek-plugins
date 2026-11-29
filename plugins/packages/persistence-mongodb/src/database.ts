import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { MongoClient } from 'mongodb'
import type { ClientSession, Collection, Db, Document } from 'mongodb'
import { MongoLease } from './lease.js'

const APPLICATION = '@dsh-workspace/persistence-mongodb'
const ENV_CONNECTION_REF = 'DSH_PERSISTENCE_MONGODB_URL'
const DATABASE = /^[A-Za-z0-9_-]{1,63}$/
const NAMESPACE = /^[A-Za-z0-9_-]{1,128}$/
const COLLECTIONS = ['_dsh_meta','_dsh_leases','_dsh_blob_chunks','_dsh_kv_units','_dsh_kv_records','_dsh_kv_globals','_dsh_sessions','_dsh_session_events']

export interface DatabaseOptions {
  connectionString: string
  database: string
  namespace: string
  tlsCAFile?: string
  maxConnections?: number
  connectionTimeoutMs?: number
  operationTimeoutMs?: number
  leaseDurationMs?: number
}

export class UnknownCommitError extends Error { override readonly name = 'UnknownCommitError' }

/** Transactional MongoDB provider. A namespace is owned by one live Host. */
export class MongoDatabase {
  readonly client: MongoClient
  readonly namespace: string
  readonly leaseDurationMs: number
  readonly operationTimeoutMs: number
  readonly ready: Promise<void>
  private native?: Db
  private lease?: MongoLease
  private closing?: Promise<void>
  private closed = false
  private failed = false
  private readonly drains = new Set<() => Promise<void>>()
  private readonly failures = new Set<() => void>()

  constructor(readonly options: DatabaseOptions) {
    if (!/^mongodb(?:\+srv)?:\/\//.test(options.connectionString)) throw new TypeError('A MongoDB connection URI is required.')
    if (!DATABASE.test(options.database)) throw new TypeError('Invalid MongoDB database name.')
    if (!NAMESPACE.test(options.namespace)) throw new TypeError('Invalid MongoDB namespace.')
    this.namespace = options.namespace
    this.leaseDurationMs = options.leaseDurationMs ?? 120000
    this.operationTimeoutMs = options.operationTimeoutMs ?? 30000
    try {
      this.client = new MongoClient(options.connectionString, {
        maxPoolSize:options.maxConnections ?? 10, serverSelectionTimeoutMS:options.connectionTimeoutMs ?? 10000,
        connectTimeoutMS:options.connectionTimeoutMs ?? 10000, socketTimeoutMS:this.operationTimeoutMs,
        waitQueueTimeoutMS:this.operationTimeoutMs, readPreference:'primary',readConcern:{level:'majority'},
        writeConcern:{w:'majority',journal:true,wtimeoutMS:this.operationTimeoutMs},
        ...(options.tlsCAFile ? {tlsCAFile:options.tlsCAFile} : {}),
      })
    } catch { throw new TypeError('Invalid MongoDB connection configuration.') }
    this.ready = this.initialize()
    void this.ready.catch(() => {})
  }

  collection<T extends Document>(name: string): Collection<T> { this.assertActive(); return this.rawCollection<T>(name) }
  rawCollection<T extends Document>(name: string): Collection<T> {
    if (!COLLECTIONS.includes(name)) throw new Error('Unknown persistence collection.')
    if (!this.native) throw new Error('MongoDB persistence is not initialized.')
    return this.native.collection<T>(name)
  }
  assertActive(): void { if (this.closed || this.failed) throw new Error('MongoDB persistence is closed or lost ownership; restart the Host.'); this.lease?.assertOwned() }

  private async initialize(): Promise<void> {
    try {
      await this.client.connect()
      this.native = this.client.db(this.options.database)
      const topology = await this.native.command({hello:1})
      if (typeof topology.maxWireVersion !== 'number' || topology.maxWireVersion < 13) throw new Error('MongoDB persistence requires MongoDB Server 5.0 or newer.')
      if (!topology.setName && topology.msg !== 'isdbgrid') throw new Error('MongoDB persistence requires a replica set or mongos for atomic multi-document writes; standalone servers are not supported.')
      const existing = await this.native.listCollections({},{nameOnly:true}).toArray()
      if (!existing.some(value=>value.name==='_dsh_meta') && existing.some(value=>COLLECTIONS.includes(value.name))) throw new Error('Database contains unrecognized reserved persistence collections; choose an empty database.')
      for (const name of COLLECTIONS) {
        try { await this.native.createCollection(name) }
        catch (error) { if (!(typeof error === 'object' && error !== null && 'code' in error && error.code === 48)) throw error }
      }
      const meta = this.rawCollection<{_id:string;application:string;version:number}>('_dsh_meta')
      try { await meta.updateOne({_id:'format'},{$setOnInsert:{application:APPLICATION,version:1}},{upsert:true}) }
      catch(error) { if (!(typeof error==='object'&&error!==null&&'code'in error&&error.code===11000))throw error }
      const format = await meta.findOne({_id:'format'})
      if (format?.application !== APPLICATION || format.version !== 1) throw new Error('Unsupported MongoDB persistence storage format.')
      await this.rawCollection('_dsh_blob_chunks').createIndex({namespace:1,ref:1,part:1},{unique:true})
      await this.rawCollection('_dsh_kv_units').createIndex({namespace:1,name:1},{unique:true})
      await this.rawCollection('_dsh_kv_records').createIndex({namespace:1,unit:1,table:1,keyHash:1},{unique:true})
      await this.rawCollection('_dsh_kv_globals').createIndex({namespace:1,unit:1},{unique:true})
      await this.rawCollection('_dsh_sessions').createIndex({namespace:1},{name:'sessions_namespace'})
      await this.rawCollection('_dsh_session_events').createIndex({namespace:1,sid:1,seq:1},{unique:true})
      this.lease = await MongoLease.acquire(this, 'namespace', () => this.fail())
    } catch (error) { await this.client.close(); throw error }
  }

  async transaction<T>(operation: (session: ClientSession) => Promise<T>, readOnly = false): Promise<T> {
    await this.ready
    this.assertActive()
    const deadline = Date.now() + this.operationTimeoutMs
    for (;;) {
      const session = this.client.startSession()
      let committing = false
      try {
        session.startTransaction({readConcern:{level:'snapshot'},writeConcern:{w:'majority',journal:true},readPreference:'primary',maxCommitTimeMS:this.operationTimeoutMs})
        if (!readOnly) await this.lease!.fence(session)
        const value = await operation(session)
        committing = true
        for (;;) {
          try { await session.commitTransaction(); break }
          catch (error) {
            if (hasLabel(error,'UnknownTransactionCommitResult') && Date.now() < deadline) continue
            if (!readOnly) { this.fail(); throw new UnknownCommitError('MongoDB transaction commit outcome is unknown; restart and inspect persisted state before retrying.', {cause:error}) }
            throw error
          }
        }
        this.assertActive()
        return value
      } catch (error) {
        await session.abortTransaction().catch(() => {})
        if (!committing && hasLabel(error,'TransientTransactionError') && Date.now() < deadline) continue
        throw error
      } finally { await session.endSession() }
    }
  }

  registerDrain(drain: () => Promise<void>): () => void { this.drains.add(drain); return () => {this.drains.delete(drain)} }
  onFailure(listener: () => void): () => void { this.failures.add(listener); return () => {this.failures.delete(listener)} }
  private fail(): void { if (this.failed || this.closed) return; this.failed=true; for (const listener of this.failures) listener() }
  close(): Promise<void> {
    return this.closing ??= (async () => {
      await this.ready.catch(() => {})
      const drained = await Promise.allSettled([...this.drains].map(drain => drain()))
      await this.lease?.release().catch(() => {})
      this.closed=true
      await this.client.close()
      const failures = drained.filter(value=>value.status==='rejected').map(value=>value.reason)
      if (failures.length) throw new AggregateError(failures,'MongoDB persistence could not drain pending writes.')
    })()
  }
}

function hasLabel(error: unknown, label: string): boolean { return typeof error === 'object' && error !== null && 'hasErrorLabel' in error && typeof error.hasErrorLabel === 'function' && error.hasErrorLabel(label) }

declare module '@deepseek-ai/cordis' { interface Context { mongodbPersistence: MongoDatabase } }
export const name = 'mongodb-database'
export const inject = ['credentials']
export interface Config {
  connectionRef: string
  database: string
  namespace: string
  startupEnvironment?: boolean
  tlsCAFile?: string
  maxConnections: number
  connectionTimeoutMs: number
  operationTimeoutMs: number
  leaseDurationMs: number
}
export const Config: z<Config> = z.object({
  connectionRef:z.string().pattern(/^[A-Za-z_][A-Za-z0-9_]*$/).default('DSH_MONGODB_URL'),
  startupEnvironment: z.boolean(),
  database:z.string().pattern(DATABASE).default('dsh'),namespace:z.string().pattern(NAMESPACE).required(),
  tlsCAFile:z.string(),maxConnections:z.natural().min(1).max(100).default(10),
  connectionTimeoutMs:z.natural().min(1).max(300000).default(10000),operationTimeoutMs:z.natural().min(1).max(300000).default(30000),
  leaseDurationMs:z.natural().min(30000).max(600000).default(120000),
})
export async function apply(ctx: Context, config: Config): Promise<void> {
  const { startupEnvironment, ...options } = config
  const reference = startupEnvironment ? ENV_CONNECTION_REF : config.connectionRef
  const connectionString = startupEnvironment
    ? process.env[reference]?.trim()
    : (await ctx.credentials.resolve(credentialRef(reference)))?.value
  if (!connectionString) throw new Error(`Configure ${reference} before enabling MongoDB persistence.`)
  const database = new MongoDatabase({ ...options, connectionString })
  ctx.effect(()=>()=>database.close(),'mongodb-database.connections')
  ctx.effect(()=>database.onFailure(()=>{void ctx.fiber.dispose()}),'mongodb-database.ownership')
  await database.ready
  ctx.provide('mongodbPersistence',database)
}
