import { createHash, randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { Client, QueryResultRow } from 'pg'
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
import type { PostgresDatabase } from './database.js'
import { isPostgresDisconnect, PostgresRecoveryError } from './internal/postgres-recovery.js'
import { PostgresSessionHandle } from './session-handle.js'
import { SessionWriteLease } from './session-lease.js'

interface SessionRow extends QueryResultRow {
  id: string
  header: SessionHeader
  inherited_event_count: string
  next_seq: string
  revision: string
}

interface PendingSession {
  header: SessionHeader
  inheritedEventCount: SessionLogOffset
  revision: ReturnType<typeof SessionPersistenceRevision>
}

export interface SessionWritePosition {
  cursor: number
  revision: string
}

/** Trusted Host capability. The caller owns authorization and Agent shutdown. */
export interface CentralSessionPurgeV1 {
  readonly version: 1
  purge(sessionId: SessionId, signal?: AbortSignal): Promise<void>
}

export class SessionPurgeError extends Error {
  constructor(readonly code: 'SESSION_PURGE_BUSY' | 'SESSION_PURGE_DESCENDANTS') {
    super(code === 'SESSION_PURGE_BUSY'
      ? 'The session persistence is still in use.'
      : 'The session still has retained descendants.')
  }
}

/** Create provider-owned session tables without modifying unrelated schema objects. */
export async function initializeSessionTables(database: PostgresDatabase): Promise<void> {
  await database.ready
  const client = await database.pool.connect()
  let discard = false
  const onError = () => { discard = true }
  client.on('error', onError)
  try {
    await client.query('BEGIN')
    await database.guardWrite(client)
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`${database.table('sessions')}:schema:v1`])
    await client.query(`CREATE TABLE IF NOT EXISTS ${database.table('sessions')} (
      namespace text NOT NULL,
      id text NOT NULL,
      header json NOT NULL,
      inherited_event_count bigint NOT NULL CHECK (inherited_event_count BETWEEN 0 AND 9007199254740991),
      next_seq bigint NOT NULL DEFAULT 0 CHECK (next_seq BETWEEN 0 AND 9007199254740991),
      revision uuid NOT NULL,
      PRIMARY KEY (namespace, id)
    )`)
    await client.query(`CREATE TABLE IF NOT EXISTS ${database.table('session_events')} (
      namespace text NOT NULL,
      session_id text NOT NULL,
      seq bigint NOT NULL CHECK (seq BETWEEN 0 AND 9007199254740991),
      event json NOT NULL,
      PRIMARY KEY (namespace, session_id, seq),
      FOREIGN KEY (namespace, session_id) REFERENCES ${database.table('sessions')}(namespace, id) ON DELETE CASCADE
    )`)
    await client.query(`CREATE TABLE IF NOT EXISTS ${database.table('session_purges')} (
      namespace text NOT NULL,
      id text NOT NULL,
      PRIMARY KEY (namespace, id)
    )`)
    await client.query('COMMIT')
  } catch (error) {
    if (isPostgresDisconnect(error)) discard = true
    if (!discard) await client.query('ROLLBACK').catch(() => { discard = true })
    throw error
  } finally { client.off('error', onError); client.release(discard) }
}

/** Durable SessionPersistence provider with append-only transactions and session-owned write locks. */
export class PostgresSessionPersistence extends SessionPersistence {
  static inject = ['postgresPersistence', 'sessions']
  override readonly name = 'session-persistence-postgres'
  readonly ready: Promise<void>
  readonly centralSessionPurge: CentralSessionPurgeV1
  readonly centralSessionDurability: {
    readonly version: 1
    readonly backend: 'postgres'
    readonly generation: string
    readonly ready: Promise<void>
    readonly available: boolean
  }
  private readonly database: PostgresDatabase
  private readonly handles = new Set<PostgresSessionHandle>()
  private readonly writers = new Map<SessionId, PostgresSessionHandle | null>()
  private readonly pending = new Map<SessionId, PendingSession>()
  private readonly creatingParents = new Map<SessionId, SessionId>()
  private readonly openingReaders = new Map<SessionId, number>()
  private readonly purges = new Map<SessionId, Promise<void>>()
  private readonly revisionPrefix = randomUUID()
  private disposed = false
  private closing: Promise<void> | undefined

  constructor(ctx: Context) {
    super(ctx)
    this.database = ctx.postgresPersistence
    this.ready = initializeSessionTables(this.database)
    this.ready.catch(() => {})
    this.centralSessionPurge = Object.freeze({
      version: 1,
      purge: (sessionId: SessionId, signal?: AbortSignal) => this.purge(sessionId, signal),
    })
    const backend = this
    let initialized = false
    void this.ready.then(() => { initialized = true }, () => {})
    this.centralSessionDurability = Object.freeze({
      version: 1,
      backend: 'postgres',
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
    }, 'PostgreSQL session routing and handles')
  }

  async create(header: SessionHeader, options?: SessionPersistenceCreateOptions): Promise<SessionHandle> {
    this.assertActive()
    options?.signal?.throwIfAborted()
    const snapshot = materializeCreateHeader(header)
    assertVersion(snapshot)
    if (snapshot.isSeeded && options?.inheritedEventCount === undefined) throw new Error('seeded session header requires an inherited event count')
    const inheritedEventCount = SessionLogOffset(options?.inheritedEventCount ?? 0)
    if (!snapshot.isSeeded && inheritedEventCount !== 0) throw new Error('unseeded session header inherited event count must be 0')
    if (this.writers.has(snapshot.id) || this.purges.has(snapshot.id)) throw new SessionAlreadyExistsError(snapshot.id)
    if (snapshot.parentSession !== undefined) {
      this.assertNotPurging(snapshot.parentSession)
      this.creatingParents.set(snapshot.id, snapshot.parentSession)
    }
    this.writers.set(snapshot.id, null)
    let lease: SessionWriteLease | undefined
    let handle: PostgresSessionHandle | undefined
    try {
      await this.ready
      options?.signal?.throwIfAborted()
      try { lease = await SessionWriteLease.acquire(this.database, snapshot.id) } catch (error) {
        if (error instanceof SessionAlreadyOwnedError) throw new SessionAlreadyExistsError(snapshot.id)
        throw error
      }
      if (await this.readRow(snapshot.id)) throw new SessionAlreadyExistsError(snapshot.id)
      await this.assertNotPurged(lease.client, snapshot)
      options?.signal?.throwIfAborted()
      this.assertActive()
      this.pending.set(snapshot.id, { header: snapshot, inheritedEventCount, revision: SessionPersistenceRevision(`pending:${randomUUID()}`) })
      handle = this.adopt(new PostgresSessionHandle(this, snapshot.id, snapshot, 'write', inheritedEventCount, 0, false, lease))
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
    } finally {
      this.creatingParents.delete(snapshot.id)
    }
  }

  async open(id: SessionId, access: SessionAccess, options?: SessionPersistenceOpenOptions): Promise<SessionHandle> {
    this.assertActive()
    options?.signal?.throwIfAborted()
    this.assertNotPurging(id)
    if (access === 'write' && this.writers.has(id)) throw new SessionAlreadyOwnedError(id)
    if (access === 'write') this.writers.set(id, null)
    else this.openingReaders.set(id, (this.openingReaders.get(id) ?? 0) + 1)
    let lease: SessionWriteLease | undefined
    try {
      await this.ready
      this.assertActive()
      this.assertNotPurging(id)
      const pending = this.pending.get(id)
      if (pending && access === 'read') {
        return this.adopt(new PostgresSessionHandle(this, id, pending.header, 'read', pending.inheritedEventCount, 0, false))
      }
      if (!await this.readRow(id)) throw new SessionPersistenceNotFoundError(id)
      if (access === 'write') lease = await SessionWriteLease.acquire(this.database, id)
      const stored = await this.readStored(id, options?.signal)
      options?.signal?.throwIfAborted()
      this.assertActive()
      this.assertNotPurging(id)
      return this.adopt(new PostgresSessionHandle(this, id, stored.header, access, stored.inheritedEventCount, stored.events.length, true, lease, stored.revision))
    } catch (error) {
      if (access === 'write') this.writers.delete(id)
      await lease?.release()
      throw error
    } finally {
      if (access === 'read') {
        const opening = this.openingReaders.get(id) ?? 1
        if (opening === 1) this.openingReaders.delete(id)
        else this.openingReaders.set(id, opening - 1)
      }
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
    const result = await this.database.read(pool => pool.query<SessionRow>(`SELECT id, header, inherited_event_count, next_seq, revision FROM ${this.database.table('sessions')} WHERE namespace = $1`, [this.database.namespace]), options?.signal)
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
    if (errors.length) throw new AggregateError(errors, 'PostgreSQL session flush failed')
  }

  async readEvents(id: SessionId, signal?: AbortSignal): Promise<SessionEvent[]> {
    signal?.throwIfAborted()
    if (this.pending.has(id)) return []
    return (await this.readStored(id, signal)).events
  }

  async acquireWriteLease(id: SessionId): Promise<SessionWriteLease> {
    try { return await SessionWriteLease.acquire(this.database, id) }
    catch (error) {
      if (error instanceof SessionAlreadyOwnedError) throw new PostgresRecoveryError('DATABASE_UNAVAILABLE')
      throw error
    }
  }

  async writePosition(id: SessionId, lease: SessionWriteLease): Promise<SessionWritePosition | undefined> {
    try {
      lease.assertOwned()
      const row = await this.readRow(id, lease.client)
      lease.assertOwned()
      return row && { cursor: safeCount(row.next_seq), revision: row.revision }
    } catch (error) {
      if (!lease.active || isPostgresDisconnect(error)) {
        lease.markLost()
        await lease.release().catch(() => {})
        throw new PostgresRecoveryError('DATABASE_UNAVAILABLE', { cause: error })
      }
      throw error
    }
  }

  /** Public to permit backend contract tests to inject storage failures at the actual durable boundary. */
  async persistBatch(header: SessionHeader, events: readonly SessionEvent[], previous: SessionWritePosition | undefined, next: SessionWritePosition, inheritedEventCount: SessionLogOffset, lease: SessionWriteLease): Promise<void> {
    await this.transaction(lease, async () => {
      if (!previous) await this.insertHeader(lease, header, inheritedEventCount, next.revision)
      const result = await lease.client.query<SessionRow>(`SELECT id, header, inherited_event_count, next_seq, revision FROM ${this.database.table('sessions')} WHERE namespace=$1 AND id=$2 FOR UPDATE`, [this.database.namespace, storageId(header.id)])
      const row = result.rows[0]
      if (!row) throw new SessionPersistenceNotFoundError(header.id)
      assertStoredId(header.id, readHeader(row))
      const cursor = safeCount(row.next_seq)
      if (previous && (row.revision !== previous.revision || cursor !== previous.cursor)) throw new PostgresRecoveryError('SESSION_REOPEN_REQUIRED')
      assertContiguous(header.id, events, cursor)
      if (events.length) {
        // JSON array expansion keeps the append one round trip without a parameter per event.
        await lease.client.query(`INSERT INTO ${this.database.table('session_events')} (namespace, session_id, seq, event)
          SELECT $1, $2, $3::bigint + item.ordinality - 1, item.event
          FROM json_array_elements($4::json) WITH ORDINALITY AS item(event, ordinality)`, [this.database.namespace, storageId(header.id), cursor, JSON.stringify(events)])
        await lease.client.query(`UPDATE ${this.database.table('sessions')} SET next_seq=$3, revision=$4 WHERE namespace=$1 AND id=$2`, [this.database.namespace, storageId(header.id), next.cursor, next.revision])
      }
    })
  }

  async persistHeader(header: SessionHeader, inheritedEventCount: SessionLogOffset, revision: string, lease: SessionWriteLease): Promise<void> {
    await this.transaction(lease, () => this.insertHeader(lease, header, inheritedEventCount, revision))
  }

  confirmWrite(id: SessionId): void { this.pending.delete(id) }

  releaseHandle(handle: PostgresSessionHandle, materialized: boolean): void {
    this.handles.delete(handle)
    if (handle.access !== 'write') return
    this.writers.delete(handle.id)
    if (!materialized) this.pending.delete(handle.id)
  }

  private adopt(handle: PostgresSessionHandle): PostgresSessionHandle {
    this.handles.add(handle)
    if (handle.access === 'write') this.writers.set(handle.id, handle)
    return handle
  }

  private async purge(id: SessionId, signal?: AbortSignal): Promise<void> {
    this.assertActive()
    signal?.throwIfAborted()
    if (this.purges.has(id)) throw new SessionPurgeError('SESSION_PURGE_BUSY')

    const operation = this.purgeWithLease(id, signal)
    this.purges.set(id, operation)
    try { await operation }
    finally { this.purges.delete(id) }
  }

  private async purgeWithLease(id: SessionId, signal?: AbortSignal): Promise<void> {
    await this.ready
    this.assertActive()
    signal?.throwIfAborted()
    if (this.writers.has(id) || this.openingReaders.has(id) || [...this.handles].some(handle => handle.id === id)
      || [...this.creatingParents.values()].includes(id)) throw new SessionPurgeError('SESSION_PURGE_BUSY')
    if ([...this.pending.values()].some(pending => pending.header.parentSession === id)) {
      throw new SessionPurgeError('SESSION_PURGE_DESCENDANTS')
    }

    let lease: SessionWriteLease
    try { lease = await SessionWriteLease.acquire(this.database, id) }
    catch (error) {
      if (error instanceof SessionAlreadyOwnedError) throw new SessionPurgeError('SESSION_PURGE_BUSY')
      throw error
    }
    try {
      this.assertActive()
      signal?.throwIfAborted()
      const client = lease.client
      const namespace = this.database.namespace
      const storedId = storageId(id)
      await this.transaction(lease, async () => {
        await this.lockParentLifecycle(client, id)
        // Compare decoded headers as PostgreSQL JSON text extraction rejects NUL and isolated surrogates.
        const children = await client.query<Pick<SessionRow, 'id' | 'header' | 'inherited_event_count'>>(
          `SELECT id, header, inherited_event_count FROM ${this.database.table('sessions')} WHERE namespace=$1`, [namespace],
        )
        if (children.rows.some(row => readHeader(row).parentSession === id)) {
          throw new SessionPurgeError('SESSION_PURGE_DESCENDANTS')
        }
        signal?.throwIfAborted()
        await client.query(`INSERT INTO ${this.database.table('session_purges')} (namespace,id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [namespace, storedId])
        await client.query(`DELETE FROM ${this.database.table('sessions')} WHERE namespace=$1 AND id=$2`, [namespace, storedId])
        signal?.throwIfAborted()
      })
    } finally { await lease.release() }
  }

  private assertNotPurging(id: SessionId): void {
    if (this.purges.has(id)) throw new SessionPersistenceNotFoundError(id)
  }

  private async assertNotPurged(client: Client, header: SessionHeader): Promise<void> {
    const ownKey = storageId(header.id)
    const parentKey = header.parentSession === undefined ? undefined : storageId(header.parentSession)
    const keys = parentKey === undefined ? [ownKey] : [ownKey, parentKey]
    const { rows } = await client.query<{ id: string }>(`SELECT id FROM ${this.database.table('session_purges')} WHERE namespace=$1 AND id=ANY($2::text[])`, [this.database.namespace, keys])
    if (rows.some(row => row.id === ownKey)) throw new SessionAlreadyExistsError(header.id)
    if (header.parentSession !== undefined && rows.some(row => row.id === parentKey)) {
      throw new SessionPersistenceNotFoundError(header.parentSession)
    }
  }

  private async lockParentLifecycle(client: Client, id: SessionId): Promise<void> {
    const key = JSON.stringify([this.database.table('sessions'), this.database.namespace, 'parent-lifecycle', storageId(id)])
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key])
  }

  private async insertHeader(lease: SessionWriteLease, header: SessionHeader, inheritedEventCount: SessionLogOffset, revision: string): Promise<void> {
    if (header.parentSession !== undefined) await this.lockParentLifecycle(lease.client, header.parentSession)
    await this.assertNotPurged(lease.client, header)
    try {
      await lease.client.query(`INSERT INTO ${this.database.table('sessions')} (namespace, id, header, inherited_event_count, next_seq, revision) VALUES ($1,$2,$3::json,$4,0,$5)`, [this.database.namespace, storageId(header.id), JSON.stringify(header), inheritedEventCount, revision])
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === '23505') throw new SessionAlreadyExistsError(header.id)
      throw error
    }
  }

  private async transaction(lease: SessionWriteLease, operation: () => Promise<void>): Promise<void> {
    if (!lease.active) throw new PostgresRecoveryError('DATABASE_UNAVAILABLE')
    let committing = false
    try {
      await lease.client.query('BEGIN ISOLATION LEVEL READ COMMITTED')
      await this.database.guardWrite(lease.client)
      await lease.client.query('SET LOCAL synchronous_commit = on')
      await operation()
      committing = true
      await lease.client.query('COMMIT')
    } catch (error) {
      let discard = committing || isPostgresDisconnect(error)
      if (!discard) await lease.client.query('ROLLBACK').catch(() => { discard = true })
      if (discard) {
        lease.markLost()
        await lease.release().catch(() => {})
      }
      if (committing) throw new PostgresRecoveryError('WRITE_OUTCOME_UNKNOWN', { cause: error })
      if (isPostgresDisconnect(error)) throw new PostgresRecoveryError('DATABASE_UNAVAILABLE', { cause: error })
      throw error
    }
  }

  private async readRow(id: SessionId, client?: Client): Promise<SessionRow | undefined> {
    const sql = `SELECT id, header, inherited_event_count, next_seq, revision FROM ${this.database.table('sessions')} WHERE namespace=$1 AND id=$2`
    const params = [this.database.namespace, storageId(id)]
    const row = (await (client ? client.query<SessionRow>(sql, params) : this.database.read(pool => pool.query<SessionRow>(sql, params)))).rows[0]
    if (row) assertStoredId(id, readHeader(row))
    return row
  }

  private async readStored(id: SessionId, signal?: AbortSignal): Promise<{header: SessionHeader; inheritedEventCount: SessionLogOffset; events: SessionEvent[]; revision: string}> {
    return this.database.read(async pool => {
      const client = await pool.connect()
      let discard = false
      const onError = () => { discard = true }
      client.on('error', onError)
      try {
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
        const row = await this.readRow(id, client)
        if (!row) throw new SessionPersistenceNotFoundError(id)
        const header = readHeader(row)
        const inheritedEventCount = SessionLogOffset(safeCount(row.inherited_event_count))
        const result = await client.query<{ seq: string; event: SessionEvent }>(`SELECT seq, event FROM ${this.database.table('session_events')} WHERE namespace=$1 AND session_id=$2 ORDER BY seq`, [this.database.namespace, storageId(id)])
        const events = result.rows.map((item, index) => {
          if (typeof item.event !== 'object' || item.event === null || Array.isArray(item.event)
            || safeCount(item.seq) !== index || item.event.seq !== index) {
            throw new SessionPersistenceCorruptionError(`session "${id}": event sequence is not contiguous`, {})
          }
          return item.event
        })
        if (events.length !== safeCount(row.next_seq)) throw new SessionPersistenceCorruptionError(`session "${id}": stored event count does not match its log`, {})
        validateStoredEvents(header, events)
        signal?.throwIfAborted()
        await client.query('COMMIT')
        return { header, inheritedEventCount, events, revision: row.revision }
      } catch (error) {
        if (isPostgresDisconnect(error)) discard = true
        if (!discard) await client.query('ROLLBACK').catch(() => { discard = true })
        throw error
      } finally { client.off('error', onError); client.release(discard) }
    }, signal)
  }

  private snapshot(row: SessionRow): SessionPersistenceSnapshot {
    return {
      header: readHeader(row), eventCount: safeCount(row.next_seq),
      revision: SessionPersistenceRevision(`${this.revisionPrefix}:${row.id}:${row.revision}`),
      formatStatus: 'current',
    }
  }

  private assertActive(): void {
    if (this.disposed) throw new Error('PostgreSQL session persistence is disposed')
  }

  private closeAll(): Promise<void> {
    return this.closing ??= (async () => {
      this.disposed = true
      const results = await Promise.allSettled([...this.handles].map(handle => handle.close()))
      await Promise.allSettled([...this.purges.values()])
      const errors = results.filter(result => result.status === 'rejected').map(result => result.reason)
      if (errors.length) throw new AggregateError(errors, 'PostgreSQL session persistence teardown failed')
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

function readHeader(row: Pick<SessionRow, 'id' | 'header' | 'inherited_event_count'>): SessionHeader {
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

export default PostgresSessionPersistence
