import { randomUUID } from 'node:crypto'
import type { SessionEvent, SessionHeader, SessionId, SessionLogOffset } from '@deepseek-ai/dsh-session'
import {
  assertContiguous, materializeAppendBatch,
  SessionHandleClosedError, SessionReadOnlyError,
} from '@deepseek-ai/dsh-session-persistence'
import type {
  SessionAccess, SessionHandle, SessionHandleAppendOptions, SessionHandleFlushOptions,
  SessionHandleReadOptions, SessionHandleReadResult,
} from '@deepseek-ai/dsh-session-persistence'
import { postgresRecoveryCode, PostgresRecoveryError } from './internal/postgres-recovery.js'
import type { PostgresSessionPersistence, SessionWritePosition } from './session.js'
import type { SessionWriteLease } from './session-lease.js'

/** PostgreSQL live-event batch window, bounded independently of model streaming. */
export const LIVE_WRITE_BATCH_MAX_DELAY_MS = 200

export class PostgresSessionHandle implements SessionHandle {
  private chain: Promise<unknown> = Promise.resolve()
  private closing: Promise<void> | undefined
  private closed = false
  private observedLength = 0
  private buffered: SessionEvent[] = []
  private timer: ReturnType<typeof setTimeout> | undefined
  private paused = false
  private draining: Promise<void> | undefined
  private uncertain?: SessionWritePosition
  private reopenRequired = false

  constructor(
    private readonly storage: PostgresSessionPersistence,
    readonly id: SessionId,
    readonly header: SessionHeader,
    readonly access: SessionAccess,
    readonly inheritedEventCount: SessionLogOffset,
    private cursor: number,
    private materialized: boolean,
    private lease?: SessionWriteLease,
    private revision?: string,
  ) {}

  async read(offset = 0, length = Number.MAX_SAFE_INTEGER, options?: SessionHandleReadOptions): Promise<SessionHandleReadResult> {
    this.assertOpen('read')
    if (!Number.isSafeInteger(offset) || offset < 0) throw new TypeError('read offset must be a non-negative safe integer')
    if (!Number.isSafeInteger(length) || length < 0) throw new TypeError('read length must be a non-negative safe integer')
    options?.signal?.throwIfAborted()
    const events = await this.storage.readEvents(this.id, options?.signal)
    if (events.length < this.observedLength) throw new Error(`session "${this.id}": stored log shrank below a previously observed prefix`)
    this.observedLength = events.length
    return { eventState: 'detached', events: events.slice(offset, offset + length) }
  }

  async append(events: readonly SessionEvent[], options?: SessionHandleAppendOptions): Promise<void> {
    this.assertOpen('append')
    const batch = materializeAppendBatch(events)
    return this.enqueueChain(async () => {
      options?.signal?.throwIfAborted()
      await this.persistContiguous(batch)
    })
  }

  async flush(options?: SessionHandleFlushOptions): Promise<void> {
    this.assertOpen('flush')
    if (this.access !== 'write') throw new SessionReadOnlyError(this.id, 'flush')
    options?.signal?.throwIfAborted()
    await this.drainLive()
    return this.enqueueChain(async () => {
      options?.signal?.throwIfAborted()
      const lease = await this.ensureWriteLease()
      options?.signal?.throwIfAborted()
      if (this.materialized) return
      const next = { cursor: 0, revision: randomUUID() }
      await this.recordWrite(next, () => this.storage.persistHeader(this.header, this.inheritedEventCount, next.revision, lease))
    })
  }

  close(): Promise<void> {
    return this.closing ??= (async () => {
      let failure: unknown
      try {
        for (;;) {
          await this.drainLive()
          await this.chain
          if (this.buffered.length === 0) break
        }
      } catch (error) { failure = error }
      await this.chain
      this.closed = true
      if (this.timer) clearTimeout(this.timer)
      this.storage.releaseHandle(this, this.materialized)
      try { await this.lease?.release() } catch (error) {
        if (failure !== undefined) throw new AggregateError([failure, error], `session "${this.id}": close failed`)
        throw error
      }
      if (failure !== undefined) throw failure instanceof Error ? failure : new Error(String(failure))
    })()
  }

  [Symbol.asyncDispose](): Promise<void> { return this.close() }

  enqueueLive(event: SessionEvent, reportFailure: (error: unknown) => void): void {
    if (this.closed) return
    this.buffered.push(structuredClone(event))
    if (this.timer || this.paused) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      this.drainLive().catch(reportFailure)
    }, LIVE_WRITE_BATCH_MAX_DELAY_MS)
    this.timer.unref()
  }

  drainLive(): Promise<void> {
    return this.draining ??= this.drainBuffered().finally(() => { this.draining = undefined })
  }

  private async drainBuffered(): Promise<void> {
    if (this.timer) { clearTimeout(this.timer); this.timer = undefined }
    this.paused = false
    while (this.buffered.length) {
      await this.enqueueChain(async () => {
        const batch = this.buffered.splice(0)
        try { await this.persistContiguous(materializeAppendBatch(batch)) } catch (error) {
          // An ambiguous batch is reconciled by its persisted revision and is never sent twice.
          const code = postgresRecoveryCode(error)
          if (code !== 'WRITE_OUTCOME_UNKNOWN') this.buffered = batch.concat(this.buffered)
          this.paused = code !== 'DATABASE_UNAVAILABLE' && code !== 'WRITE_OUTCOME_UNKNOWN'
          throw error
        }
      })
    }
  }

  private async persistContiguous(batch: readonly SessionEvent[]): Promise<void> {
    if (this.access !== 'write') throw new SessionReadOnlyError(this.id, 'append')
    if (!batch.length) return
    const lease = await this.ensureWriteLease()
    assertContiguous(this.id, batch, this.cursor)
    const next = { cursor: this.cursor + batch.length, revision: randomUUID() }
    if (!Number.isSafeInteger(next.cursor)) throw new RangeError('Session event count exceeds a safe integer')
    await this.recordWrite(next, () => this.storage.persistBatch(this.header, batch, this.position(), next, this.inheritedEventCount, lease))
  }

  private position(): SessionWritePosition | undefined {
    return this.revision === undefined ? undefined : { cursor: this.cursor, revision: this.revision }
  }

  private async recordWrite(next: SessionWritePosition, write: () => Promise<void>): Promise<void> {
    try { await write() }
    catch (error) {
      const code = postgresRecoveryCode(error)
      if (code === 'WRITE_OUTCOME_UNKNOWN') this.uncertain = next
      if (code === 'SESSION_REOPEN_REQUIRED') await this.requireReopen()
      throw error
    }
    this.confirm(next)
  }

  private confirm(position: SessionWritePosition): void {
    this.uncertain = undefined
    this.materialized = true
    this.cursor = position.cursor
    this.revision = position.revision
    this.observedLength = Math.max(this.observedLength, this.cursor)
    this.storage.confirmWrite(this.id)
  }

  private async ensureWriteLease(): Promise<SessionWriteLease> {
    if (this.reopenRequired) throw new PostgresRecoveryError('SESSION_REOPEN_REQUIRED')
    const oldLease = this.requireLease()
    if (oldLease.active && !this.uncertain) return oldLease
    await oldLease.release().catch(() => {})
    const lease = await this.storage.acquireWriteLease(this.id)
    this.lease = lease
    try {
      const stored = await this.storage.writePosition(this.id, lease)
      const expected = this.uncertain ?? this.position()
      if (stored?.cursor !== expected?.cursor || stored?.revision !== expected?.revision) {
        await this.requireReopen()
        throw new PostgresRecoveryError('SESSION_REOPEN_REQUIRED')
      }
      if (this.uncertain) this.confirm(this.uncertain)
      return lease
    } catch (error) {
      await lease.release().catch(() => {})
      throw error
    }
  }

  private async requireReopen(): Promise<void> {
    this.reopenRequired = true
    await this.lease?.release().catch(() => {})
  }

  private requireLease(): SessionWriteLease {
    if (!this.lease) throw new SessionReadOnlyError(this.id, 'write')
    return this.lease
  }

  private enqueueChain(operation: () => Promise<void>): Promise<void> {
    const result = this.chain.then(operation)
    this.chain = result.catch(() => {})
    return result
  }

  private assertOpen(operation: string): void {
    if (this.closing || this.closed) throw new SessionHandleClosedError(this.id, operation)
  }
}
