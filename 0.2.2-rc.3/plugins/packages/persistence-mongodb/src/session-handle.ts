import type { SessionEvent, SessionHeader, SessionId, SessionLogOffset } from '@deepseek-ai/dsh-session'
import {
  assertContiguous, materializeAppendBatch,
  SessionHandleClosedError, SessionReadOnlyError,
} from '@deepseek-ai/dsh-session-persistence'
import type {
  SessionAccess, SessionHandle, SessionHandleAppendOptions, SessionHandleFlushOptions,
  SessionHandleReadOptions, SessionHandleReadResult,
} from '@deepseek-ai/dsh-session-persistence'
import type { MongoSessionPersistence } from './session.js'
import type { MongoSessionLease } from './lease.js'

/** MongoDB live-event batch window, bounded independently of model streaming. */
export const LIVE_WRITE_BATCH_MAX_DELAY_MS = 200

export class MongoSessionHandle implements SessionHandle {
  private chain: Promise<unknown> = Promise.resolve()
  private closing: Promise<void> | undefined
  private closed = false
  private observedLength = 0
  private buffered: SessionEvent[] = []
  private timer: ReturnType<typeof setTimeout> | undefined
  private paused = false
  private draining: Promise<void> | undefined

  constructor(
    private readonly storage: MongoSessionPersistence,
    readonly id: SessionId,
    readonly header: SessionHeader,
    readonly access: SessionAccess,
    readonly inheritedEventCount: SessionLogOffset,
    private cursor: number,
    private materialized: boolean,
    private readonly lease?: MongoSessionLease,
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
      this.requireLease().assertOwned()
      if (this.materialized) return
      await this.storage.persistHeader(this.header, this.inheritedEventCount, this.requireLease())
      this.materialized = true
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
          this.buffered = batch.concat(this.buffered)
          this.paused = true
          throw error
        }
      })
    }
  }

  private async persistContiguous(batch: readonly SessionEvent[]): Promise<void> {
    if (this.access !== 'write') throw new SessionReadOnlyError(this.id, 'append')
    if (!batch.length) return
    const lease = this.requireLease()
    lease.assertOwned()
    assertContiguous(this.id, batch, this.cursor)
    await this.storage.persistBatch(this.header, batch, this.materialized, this.inheritedEventCount, lease)
    this.materialized = true
    this.cursor += batch.length
    this.observedLength = Math.max(this.observedLength, this.cursor)
  }

  private requireLease(): MongoSessionLease {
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
