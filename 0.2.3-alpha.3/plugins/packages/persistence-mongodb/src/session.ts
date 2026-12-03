import { createHash, randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { ClientSession } from 'mongodb'
import { identity, readBlob, writeBlob } from './blob.js'
import type { BlobReference } from './blob.js'
import { SessionId, SessionLogOffset } from '@deepseek-ai/dsh-session'
import type { Session, SessionEvent, SessionHeader } from '@deepseek-ai/dsh-session'
import {
  SessionPersistence, SessionPersistenceRevision,
  SessionAlreadyExistsError, SessionAlreadyOwnedError, SessionHandleClosedError,
  SessionPersistenceNotFoundError, SessionPersistenceCorruptionError,
  assertStoredId, assertVersion, assertContiguous, materializeCreateHeader, validateStoredEvents,
} from '@deepseek-ai/dsh-session-persistence'
import type {
  SessionAccess, SessionHandle, SessionPersistenceCreateOptions, SessionPersistenceOpenOptions,
  SessionPersistenceListOptions, SessionPersistenceStatOptions, SessionPersistenceSnapshot,
} from '@deepseek-ai/dsh-session-persistence'
import { MongoDatabase, UnknownCommitError } from './database.js'
import { MongoSessionHandle } from './session-handle.js'
import { MongoSessionLease } from './lease.js'

interface SessionRow {
  id: string
  header: SessionHeader
  inherited_event_count: number
  next_seq: number
  revision: string
}

interface PendingSession {
  header: SessionHeader
  inheritedEventCount: SessionLogOffset
  revision: ReturnType<typeof SessionPersistenceRevision>
}

interface SessionDocument {
  _id:string;namespace:string;id:string;header:BlobReference;inherited_event_count:number;next_seq:number;revision:string
}
interface EventDocument { _id:string;namespace:string;sid:string;seq:number;event:BlobReference }

/** Durable SessionPersistence provider with append-only transactions and session-owned write locks. */
export class MongoSessionPersistence extends SessionPersistence {
  static inject = ['mongodbPersistence', 'sessions']
  override readonly name = 'session-persistence-mongodb'
  readonly ready: Promise<void>
  readonly centralSessionDurability: {
    readonly version: 1
    readonly backend: 'mongodb'
    readonly generation: string
    readonly ready: Promise<void>
    readonly available: boolean
  }
  private readonly database: MongoDatabase
  private readonly handles = new Set<MongoSessionHandle>()
  private readonly opening = new Set<Promise<SessionHandle>>()
  private readonly writers = new Map<SessionId, MongoSessionHandle | null>()
  private readonly pending = new Map<SessionId, PendingSession>()
  private readonly revisionPrefix = randomUUID()
  private disposed = false
  private closing: Promise<void> | undefined

  constructor(ctx: Context) {
    super(ctx)
    this.database = ctx.mongodbPersistence
    this.ready = this.database.ready
    this.ready.catch(() => {})
    const backend = this
    let initialized = false
    void this.ready.then(() => { initialized = true }, () => {})
    this.centralSessionDurability = Object.freeze({
      version: 1,
      backend: 'mongodb',
      generation: randomUUID(),
      ready: this.ready,
      get available() {
        if (!initialized || backend.disposed) return false
        try { backend.database.assertActive(); return true } catch { return false }
      },
    })
    const unregisterDrain = this.database.registerDrain(() => this.closeAll())
    ctx.effect(function* () {
      yield async () => {
        try { await backend.closeAll() } finally { unregisterDrain() }
      }
      yield ctx.on('session/event', (session: Session, event) => {
        backend.writers.get(session.id)?.enqueueLive(event, error => {
          ctx.logger.warn(`session-persistence: background write for session "${session.id}" failed (buffered events retained): ${String(error)}`)
        })
      })
      yield ctx.on('session/flush', (session: Session) => backend.writers.get(session.id)?.flush())
      yield ctx.on('session/disposed', (session: Session) => {
        backend.writers.get(session.id)?.close().catch(error => {
          ctx.logger.warn(`session-persistence: final drain for session "${session.id}" failed: ${String(error)}`)
        })
      })
    }, 'MongoDB session routing and handles')
  }

  create(header:SessionHeader,options?:SessionPersistenceCreateOptions):Promise<SessionHandle>{return this.trackOpening(()=>this.createStored(header,options))}

  private async createStored(header: SessionHeader, options?: SessionPersistenceCreateOptions): Promise<SessionHandle> {
    this.assertActive()
    options?.signal?.throwIfAborted()
    const snapshot = materializeCreateHeader(header)
    assertVersion(snapshot)
    if (snapshot.isSeeded && options?.inheritedEventCount === undefined) throw new Error('seeded session header requires an inherited event count')
    const inheritedEventCount = SessionLogOffset(options?.inheritedEventCount ?? 0)
    if (!snapshot.isSeeded && inheritedEventCount !== 0) throw new Error('unseeded session header inherited event count must be 0')
    if (this.writers.has(snapshot.id)) throw new SessionAlreadyExistsError(snapshot.id)
    this.writers.set(snapshot.id, null)
    let lease: MongoSessionLease | undefined
    let handle: MongoSessionHandle | undefined
    try {
      await this.ready
      options?.signal?.throwIfAborted()
      try { lease = await MongoSessionLease.acquire(this.database, snapshot.id) } catch (error) {
        if (error instanceof SessionAlreadyOwnedError) throw new SessionAlreadyExistsError(snapshot.id)
        throw error
      }
      if (await this.readRow(snapshot.id)) throw new SessionAlreadyExistsError(snapshot.id)
      options?.signal?.throwIfAborted()
      this.assertActive()
      this.pending.set(snapshot.id, { header: snapshot, inheritedEventCount, revision: SessionPersistenceRevision(`pending:${randomUUID()}`) })
      handle = this.adopt(new MongoSessionHandle(this, snapshot.id, snapshot, 'write', inheritedEventCount, 0, false, lease))
      const seed = options?.parentSource?.events
      if (seed !== undefined) {
        if (seed.length === 0) await handle.flush(options)
        else await handle.append(seed, options)
      }
      return handle
    } catch (error) {
      if (handle === undefined) {
        this.writers.delete(snapshot.id)
        await lease?.release()
      } else {
        try { await handle.close() }
        catch (cleanupError) { throw new AggregateError([error, cleanupError], 'Fork creation and handle cleanup failed') }
      }
      throw error
    }
  }

  open(id:SessionId,access:SessionAccess,options?:SessionPersistenceOpenOptions):Promise<SessionHandle>{return this.trackOpening(()=>this.openStored(id,access,options))}

  private async openStored(id: SessionId, access: SessionAccess, options?: SessionPersistenceOpenOptions): Promise<SessionHandle> {
    this.assertActive()
    options?.signal?.throwIfAborted()
    if (access === 'write' && this.writers.has(id)) throw new SessionAlreadyOwnedError(id)
    if (access === 'write') this.writers.set(id, null)
    let lease: MongoSessionLease | undefined
    try {
      await this.ready
      const pending = this.pending.get(id)
      if (pending && access === 'read') {
        return this.adopt(new MongoSessionHandle(this, id, pending.header, 'read', pending.inheritedEventCount, 0, false))
      }
      if (!await this.readRow(id)) throw new SessionPersistenceNotFoundError(id)
      if (access === 'write') lease = await MongoSessionLease.acquire(this.database, id)
      const stored = await this.readStored(id, options?.signal)
      options?.signal?.throwIfAborted()
      this.assertActive()
      return this.adopt(new MongoSessionHandle(this, id, stored.header, access, stored.inheritedEventCount, stored.events.length, true, lease))
    } catch (error) {
      if (access === 'write') this.writers.delete(id)
      await lease?.release()
      throw error
    }
  }

  async stat(id: SessionId, options?: SessionPersistenceStatOptions): Promise<SessionPersistenceSnapshot | undefined> {
    this.assertActive()
    options?.signal?.throwIfAborted()
    await this.ready
    const pending = this.pending.get(id)
    if (pending) return { header: pending.header, revision: pending.revision }
    const row = await this.readRow(id)
    options?.signal?.throwIfAborted()
    return row ? this.snapshot(row) : undefined
  }

  async list(options?: SessionPersistenceListOptions): Promise<readonly SessionPersistenceSnapshot[]> {
    this.assertActive()
    options?.signal?.throwIfAborted()
    await this.ready
    const pending = new Map(this.pending)
    const documents = await this.database.collection<SessionDocument>('_dsh_sessions').find({namespace:this.database.namespace}).toArray()
    const result = {rows:[] as SessionRow[]}
    for(const row of documents)result.rows.push(await this.decodeRow(row))
    options?.signal?.throwIfAborted()
    const snapshots = new Map<SessionId, SessionPersistenceSnapshot>()
    for (const [id, value] of pending) snapshots.set(id, { header: value.header, revision: value.revision })
    for (const row of result.rows) {
      const snapshot = this.snapshot(row)
      snapshots.set(snapshot.header.id, snapshot)
    }
    return [...snapshots.values()]
  }

  async flush(): Promise<void> {
    const errors: unknown[] = []
    for (const writer of [...this.writers.values()]) {
      if (!writer) continue
      try { await writer.flush() } catch (error) {
        if (!(error instanceof SessionHandleClosedError)) errors.push(error)
      }
    }
    if (errors.length) throw new AggregateError(errors, 'MongoDB session flush failed')
  }

  async readEvents(id: SessionId, signal?: AbortSignal): Promise<SessionEvent[]> {
    signal?.throwIfAborted()
    if (this.pending.has(id)) return []
    return (await this.readStored(id, signal)).events
  }

  /** The actual atomic append boundary, exposed for provider contract tests. */
  async persistBatch(header:SessionHeader,events:readonly SessionEvent[],materialized:boolean,inheritedEventCount:SessionLogOffset,lease:MongoSessionLease):Promise<void>{
    lease.assertOwned()
    try {
      await this.database.transaction(async session=>{
        await lease.fence(session)
        if(!materialized)await this.insertHeader(session,header,inheritedEventCount)
        const row=await this.readRow(header.id,session)
        if(!row)throw new SessionPersistenceNotFoundError(header.id)
        assertStoredId(header.id,readHeader(row))
        const cursor=safeCount(row.next_seq)
        assertContiguous(header.id,events,cursor)
        const next=cursor+events.length
        if(!Number.isSafeInteger(next))throw new RangeError('Session event count exceeds a safe integer')
        for(const event of events){
          const blob=await writeBlob(this.database,event,session)
          await this.database.collection<EventDocument>('_dsh_session_events').insertOne({_id:identity(this.database.namespace,storageId(header.id),event.seq),namespace:this.database.namespace,sid:storageId(header.id),seq:event.seq,event:blob},{session})
        }
        if(events.length)await this.database.collection<SessionDocument>('_dsh_sessions').updateOne({_id:identity(this.database.namespace,storageId(header.id))},{$set:{next_seq:next,revision:randomUUID()}},{session})
      })
    }catch(error){if(error instanceof UnknownCommitError)lease.markLost();throw error}
    this.pending.delete(header.id)
  }

  async persistHeader(header:SessionHeader,inheritedEventCount:SessionLogOffset,lease:MongoSessionLease):Promise<void>{
    lease.assertOwned()
    try{await this.database.transaction(async session=>{await lease.fence(session);await this.insertHeader(session,header,inheritedEventCount)})}
    catch(error){if(error instanceof UnknownCommitError)lease.markLost();throw error}
    this.pending.delete(header.id)
  }

  releaseHandle(handle: MongoSessionHandle, materialized: boolean): void {
    this.handles.delete(handle)
    if (handle.access !== 'write') return
    this.writers.delete(handle.id)
    if (!materialized) this.pending.delete(handle.id)
  }

  private trackOpening(operation:()=>Promise<SessionHandle>):Promise<SessionHandle>{
    const pending=operation()
    this.opening.add(pending)
    void pending.then(()=>this.opening.delete(pending),()=>this.opening.delete(pending))
    return pending
  }

  private adopt(handle: MongoSessionHandle): MongoSessionHandle {
    this.handles.add(handle)
    if (handle.access === 'write') this.writers.set(handle.id, handle)
    return handle
  }

  private async insertHeader(session:ClientSession,header:SessionHeader,inheritedEventCount:SessionLogOffset):Promise<void>{
    const blob=await writeBlob(this.database,header,session)
    try{
      await this.database.collection<SessionDocument>('_dsh_sessions').insertOne({_id:identity(this.database.namespace,storageId(header.id)),namespace:this.database.namespace,id:storageId(header.id),header:blob,inherited_event_count:inheritedEventCount,next_seq:0,revision:randomUUID()},{session})
    }catch(error){if(typeof error==='object'&&error!==null&&'code'in error&&error.code===11000)throw new SessionAlreadyExistsError(header.id);throw error}
  }

  private async decodeRow(row:SessionDocument,session?:ClientSession):Promise<SessionRow>{
    let header:unknown
    try{header=await readBlob(this.database,row.header,session)}catch(cause){throw new SessionPersistenceCorruptionError('Stored MongoDB session header is corrupt.',{cause})}
    if(typeof header!=='object'||header===null||Array.isArray(header))throw new SessionPersistenceCorruptionError('Stored session header is not an object',{})
    if(row.namespace!==this.database.namespace||row._id!==identity(this.database.namespace,row.id))throw new SessionPersistenceCorruptionError('Stored MongoDB session namespace or identity is invalid.',{})
    const decoded={...row,header:header as SessionHeader}
    readHeader(decoded)
    return decoded
  }

  private async readRow(id:SessionId,session?:ClientSession):Promise<SessionRow|undefined>{
    const row=await this.database.collection<SessionDocument>('_dsh_sessions').findOne({_id:identity(this.database.namespace,storageId(id))},{session})
    if(!row)return undefined
    const decoded=await this.decodeRow(row,session)
    assertStoredId(id,readHeader(decoded))
    return decoded
  }

  private async readStored(id:SessionId,signal?:AbortSignal):Promise<{header:SessionHeader;inheritedEventCount:SessionLogOffset;events:SessionEvent[]}>{
    signal?.throwIfAborted()
    return this.database.transaction(async session=>{
      const row=await this.readRow(id,session)
      if(!row)throw new SessionPersistenceNotFoundError(id)
      const header=readHeader(row),inheritedEventCount=SessionLogOffset(safeCount(row.inherited_event_count))
      const documents=await this.database.collection<EventDocument>('_dsh_session_events').find({namespace:this.database.namespace,sid:storageId(id)},{session}).sort({seq:1}).toArray()
      const events:SessionEvent[]=[]
      for(const [index,document]of documents.entries()){
        let event:unknown
        try{event=await readBlob(this.database,document.event,session)}catch(cause){throw new SessionPersistenceCorruptionError('Stored MongoDB session event is corrupt.',{cause})}
        if(typeof event!=='object'||event===null||Array.isArray(event)||document.seq!==index||!('seq'in event)||event.seq!==index)throw new SessionPersistenceCorruptionError('Stored session event sequence is not contiguous.',{})
        events.push(event as SessionEvent)
      }
      if(events.length!==safeCount(row.next_seq))throw new SessionPersistenceCorruptionError('Stored event count does not match its log.',{})
      validateStoredEvents(header,events)
      signal?.throwIfAborted()
      return{header,inheritedEventCount,events}
    },true)
  }

  private snapshot(row: SessionRow): SessionPersistenceSnapshot {
    return {
      header: readHeader(row), eventCount: safeCount(row.next_seq),
      revision: SessionPersistenceRevision(`${this.revisionPrefix}:${row.id}:${row.revision}`),
      formatStatus: 'current',
    }
  }

  private assertActive(): void {
    if (this.disposed) throw new Error('MongoDB session persistence is disposed')
    this.database.assertActive()
  }

  private closeAll(): Promise<void> {
    return this.closing ??= (async () => {
      this.disposed = true
      await Promise.allSettled([...this.opening])
      const results = await Promise.allSettled([...this.handles].map(handle => handle.close()))
      const errors = results.filter(result => result.status === 'rejected').map(result => result.reason)
      if (errors.length) throw new AggregateError(errors, 'MongoDB session persistence teardown failed')
    })()
  }
}

function safeCount(value: string | number): number {
  const count = Number(value)
  if (!Number.isSafeInteger(count) || count < 0) throw new SessionPersistenceCorruptionError('Stored session count must be a non-negative safe integer', {})
  return count
}

/** JSON quoting preserves every UTF-16 string, including NUL and isolated surrogates, before hashing. */
function storageId(id: string): string {
  return createHash('sha256').update(JSON.stringify(id)).digest('hex')
}

function readHeader(row: SessionRow): SessionHeader {
  const header = row.header
  if (typeof header !== 'object' || header === null || Array.isArray(header)) throw new SessionPersistenceCorruptionError('Stored session header is not an object', {})
  if (typeof header.id !== 'string' || storageId(header.id) !== row.id) {
    throw new SessionPersistenceCorruptionError('Stored session identity does not match its storage key', {})
  }
  assertVersion(header)
  if (typeof header.isSeeded !== 'boolean'
    || (header.cwd !== undefined && typeof header.cwd !== 'string')
    || (header.parentSession !== undefined && typeof header.parentSession !== 'string')
    || (header.agentPreset !== undefined && typeof header.agentPreset !== 'string')
    || (header.origin !== undefined && header.origin !== 'subagent')
    || (header.delegationDepth !== undefined && (!Number.isSafeInteger(header.delegationDepth) || header.delegationDepth < 0))) {
    throw new SessionPersistenceCorruptionError(`session "${row.id}": invalid stored header`, {})
  }
  const cut = safeCount(row.inherited_event_count)
  if (!header.isSeeded && cut !== 0) throw new SessionPersistenceCorruptionError(`session "${row.id}": unseeded header has an inherited event count`, {})
  return materializeCreateHeader(header)
}

export default MongoSessionPersistence
