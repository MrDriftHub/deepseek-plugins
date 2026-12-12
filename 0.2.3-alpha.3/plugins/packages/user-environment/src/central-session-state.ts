/** Central account ownership for the official durable Session log. */
import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { SessionId, type SessionHeader } from '@deepseek-ai/dsh-session'
import type { SessionPersistence } from '@deepseek-ai/dsh-session-persistence'
import { storageBackendServiceKey, type KvFacet, type KvUnit, type StorageBackend } from '@deepseek-ai/dsh-storage'
import z from '@deepseek-ai/schemastery'
import { assertAccountId } from './policy.js'
import { SubagentHistory } from './subagent-history.js'
import { parseShutdownQueue, type ShutdownQueue } from './shutdown-queue.js'
import { EnvironmentError } from './types.js'

export const sessionOwnershipKey = 'platform.sessionOwnership.v1'
export const sessionOwnershipChanged = 'platform/session-ownership-changed'
/** Private command binding shared by the two modules of this package. */
export const centralSessionDirectoryKey = 'enterpriseSessionDirectory'

/** State published by the actual selected SessionPersistence implementation. */
export interface CentralSessionDurabilityV1 {
  readonly version: 1
  readonly backend: 'postgres' | 'mongodb'
  readonly generation: string
  readonly ready: Promise<void>
  readonly available: boolean
}

export function sessionDurability(persistence: SessionPersistence | undefined): CentralSessionDurabilityV1 | undefined {
  const state = (persistence as (SessionPersistence & { centralSessionDurability?: CentralSessionDurabilityV1 }) | undefined)?.centralSessionDurability
  return state?.version === 1 ? state : undefined
}

declare module '@deepseek-ai/cordis' {
  interface Events { [sessionOwnershipChanged](): void }
}

export interface SessionOwnershipV1 {
  readonly version: 1
  readonly accountScopedCreates: boolean
  hasSessionHistory(accountId: string): boolean
  sessionIds(accountId: string): readonly string[]
  /** Child and immediate parent, exclusively for non-activating history reads. */
  subagentHistory(accountId: string): Iterable<readonly [string, string]>
  ownsSession(accountId: string, sessionId: string): boolean
  isOrdinarySession(accountId: string, sessionId: string): boolean
  /** Central runtime callers must already hold an authenticated Agent or Session capability. */
  accountOfSession(sessionId: string): string | undefined
  sessionIdsForWorkspace(accountId: string, workspaceId: string): readonly string[]
  /** Match canonical directories so removing and re-adding a workspace retains its Sessions. */
  sessionIdsAtPath(accountId: string, cwd: string): readonly string[]
}

type SessionOwner = {
  readonly accountId: string
  readonly cwd: string
  readonly ready: boolean
} & ({ readonly kind: 'ordinary'; readonly workspaceId?: never } | { readonly kind?: never; readonly workspaceId: string })
export interface SessionDeletionReceipt {
  readonly accountId: string
  readonly deletion: 'deleting' | 'deleted'
  readonly owner?: SessionOwner
}

type StoredShutdownQueue = { queue: ShutdownQueue; readonly keys: string[] }

const table = 'sessions'
const shutdownTable = 'shutdown_inboxes'
const unitName = 'dsh_central_session_ownership'

function persistedOwner(value: unknown): SessionOwner {
  if (value === null || typeof value !== 'object') throw unavailable()
  const { kind, accountId, workspaceId, cwd, ready } = value as Record<string, unknown>
  if (typeof accountId !== 'string' || typeof cwd !== 'string' || !cwd.startsWith('/') || typeof ready !== 'boolean') throw unavailable()
  if (kind === 'ordinary' && workspaceId === undefined) return { accountId: assertAccountId(accountId), kind, cwd, ready }
  if (kind !== undefined || typeof workspaceId !== 'string' || workspaceId === '') throw unavailable()
  return { accountId: assertAccountId(accountId), workspaceId, cwd, ready }
}

function persistedDeletion(value: unknown): SessionDeletionReceipt | undefined {
  if (value === null || typeof value !== 'object' || !('deletion' in value)) return
  const { accountId, deletion, owner } = value as Record<string, unknown>
  if (typeof accountId !== 'string' || (deletion !== 'deleting' && deletion !== 'deleted')) throw unavailable()
  const account = assertAccountId(accountId)
  if (deletion === 'deleted' && owner === undefined) return { accountId: account, deletion }
  const previous = persistedOwner(owner)
  if (deletion !== 'deleting' || !previous.ready || previous.accountId !== account) throw unavailable()
  return { accountId: account, deletion, owner: previous }
}

function unavailable(): EnvironmentError {
  return new EnvironmentError('SESSION_OWNERSHIP_UNAVAILABLE', 'Central session ownership is unavailable')
}

function matches(header: SessionHeader | undefined, sessionId: string, owner: SessionOwner): boolean {
  return header?.id === sessionId && header.cwd === owner.cwd && header.origin === undefined
}

/** Only durable ready rows contribute to Remote permissions or browser projections. */
export class CentralSessionDirectory {
  private history?: SubagentHistory
  private readonly accounts = new Map<string, Set<string>>()
  private tail: Promise<void> = Promise.resolve()
  private failed = false
  private closing?: Promise<void>
  private producing = false
  private readonly shutdownWrites = new Set<Promise<void>>()
  private readonly lifecycle = new Map<string, Promise<void>>()

  private constructor(
    private readonly unit: KvUnit,
    private readonly owners: Map<string, SessionOwner>,
    private readonly deletions: Map<string, SessionDeletionReceipt>,
    private readonly notify: () => void,
    private readonly providerAvailable: () => boolean,
    private readonly shutdownQueues: Map<string, StoredShutdownQueue>,
  ) {
    for (const [sessionId, owner] of owners) this.index(sessionId, owner)
  }

  static async open(
    facet: KvFacet, persistence: Pick<SessionPersistence, 'stat'>, changed: () => void, providerAvailable = () => true,
  ): Promise<CentralSessionDirectory> {
    const unit = await facet.open({ name: unitName, version: 1, tables: [table, shutdownTable], hasGlobal: false, layout: 'per-record' })
    try {
      const { tables } = await unit.loadAll()
      const owners = new Map<string, SessionOwner>()
      const deletions = new Map<string, SessionDeletionReceipt>()
      for (const [sessionId, record] of Object.entries(tables[table] ?? {})) {
        const deletion = persistedDeletion(record)
        if (deletion !== undefined) {
          deletions.set(sessionId, deletion)
          continue
        }
        const owner = persistedOwner(record)
        if (owner.ready) {
          owners.set(sessionId, owner)
          continue
        }
        const stored = await persistence.stat(SessionId(sessionId))
        if (stored === undefined) {
          await unit.deleteRecord(table, sessionId)
          continue
        }
        if (!matches(stored.header, sessionId, owner)) throw unavailable()
        const ready = { ...owner, ready: true }
        await unit.putRecord(table, sessionId, ready)
        owners.set(sessionId, ready)
      }
      const shutdownQueues = new Map<string, StoredShutdownQueue>()
      for (const [key, record] of Object.entries(tables[shutdownTable] ?? {})) {
        const queue = parseShutdownQueue(record)
        if (queue === undefined || !key.startsWith(queue.sessionId + '-')) continue
        const existing = shutdownQueues.get(queue.sessionId)
        if (existing === undefined) shutdownQueues.set(queue.sessionId, { queue, keys: [key] })
        else {
          existing.keys.push(key)
          if (existing.queue.offset < queue.offset) existing.queue = queue
        }
      }
      return new CentralSessionDirectory(unit, owners, deletions, changed, providerAvailable, shutdownQueues)
    } catch (error) {
      try { await unit.close() }
      catch (cleanup) { throw new AggregateError([error, cleanup], 'Central session storage setup and cleanup failed') }
      throw error
    }
  }

  private changed(): void {
    this.history?.invalidate()
    this.notify()
  }

  async activate(ctx: Context): Promise<void> {
    this.assertReadable()
    if (this.producing) throw unavailable()
    const history = new SubagentHistory((id, cwd) => {
      const owner = this.owners.get(id)
      return owner?.ready && owner.workspaceId !== undefined && owner.cwd === cwd ? owner.accountId : undefined
    }, id => this.owners.has(id) || this.deletions.has(id))
    // Subscribe before the single startup scan so a short-lived child cannot fall in the gap.
    ctx.on('session/created', session => {
      if (ctx.sessions.get(session.id) === session && history.observe(session.header) && this.history === history) {
        this.changed()
      }
    }, { global: true })
    for (const session of ctx.sessions.list()) history.observe(session.header)
    for (const stored of await ctx.sessionPersistence.list()) history.observe(stored.header)
    ctx.fiber.assertActive()
    this.assertReadable()
    ctx.effect(() => {
      this.history = history
      this.producing = true
      this.changed()
      return () => {
        this.history = undefined
        this.producing = false
        this.changed()
      }
    }, 'central session creation authority')
  }

  subagentParent(accountId: string, sessionId: string): string | undefined {
    return this.readable ? this.history?.parents(accountId)?.get(sessionId) : undefined
  }

  projection(): SessionOwnershipV1 {
    const directory = this
    return Object.freeze({
      version: 1 as const,
      get accountScopedCreates() { return directory.producing && directory.readable },
      hasSessionHistory: (accountId: string) => {
        directory.assertReadable()
        return directory.ids(accountId).length > 0
      },
      sessionIds: (accountId: string) => directory.ids(accountId),
      subagentHistory: (accountId: string) => directory.readable
        ? directory.history?.parents(accountId)?.entries() ?? [] : [],
      ownsSession: (accountId: string, sessionId: string) => directory.record(accountId, sessionId) !== undefined,
      isOrdinarySession: (accountId: string, sessionId: string) => directory.record(accountId, sessionId)?.kind === 'ordinary',
      accountOfSession: (sessionId: string) => {
        const row = directory.readable ? directory.owners.get(sessionId) : undefined
        return row?.ready ? row.accountId : undefined
      },
      sessionIdsForWorkspace: (accountId: string, workspaceId: string) => directory.ids(accountId)
        .filter(sessionId => !!workspaceId && directory.owners.get(sessionId)?.workspaceId === workspaceId),
      sessionIdsAtPath: (accountId: string, cwd: string) => directory.ids(accountId)
        .filter(sessionId => {
          const row = directory.owners.get(sessionId)
          return row?.kind !== 'ordinary' && row?.cwd === cwd
        }),
    })
  }

  record(accountId: string, sessionId: string): Readonly<SessionOwner> | undefined {
    if (!this.readable) return
    const row = this.owners.get(sessionId)
    return row?.ready && row.accountId === accountId ? { ...row } : undefined
  }

  reserve(sessionId: string, accountId: string, workspaceId: string | undefined, cwd: string): Promise<void> {
    assertAccountId(accountId)
    return this.mutate(async () => {
      if (this.owners.has(sessionId) || this.deletions.has(sessionId)) throw unavailable()
      const target = workspaceId === undefined ? { kind: 'ordinary' as const } : { workspaceId }
      await this.persist(sessionId, persistedOwner({ accountId, ...target, cwd, ready: false }))
    })
  }

  confirm(sessionId: string, header: SessionHeader | undefined): Promise<void> {
    return this.mutate(async () => {
      const owner = this.owners.get(sessionId)
      if (owner === undefined || owner.ready || !matches(header, sessionId, owner)) throw unavailable()
      await this.persist(sessionId, { ...owner, ready: true })
      this.changed()
    })
  }

  discardUnwritten(sessionId: string, persistence: Pick<SessionPersistence, 'stat'>): Promise<void> {
    return this.mutate(async () => {
      if (this.owners.get(sessionId)?.ready !== false || await persistence.stat(SessionId(sessionId)) !== undefined) return
      try { await this.unit.deleteRecord(table, sessionId) }
      catch (error) { this.fail(); throw error }
      this.owners.delete(sessionId)
    })
  }

  /** Serialize account archive/restore and permanent deletion of this exact session. */
  withLifecycle<T>(sessionId: string, operation: () => Promise<T>): Promise<T> {
    const pending = (this.lifecycle.get(sessionId) ?? Promise.resolve()).then(operation)
    const settled = pending.then(() => {}, () => {})
    this.lifecycle.set(sessionId, settled)
    void settled.then(() => {
      if (this.lifecycle.get(sessionId) === settled) this.lifecycle.delete(sessionId)
    })
    return pending
  }

  isDeletedOrDeleting(sessionId: string): boolean { return this.deletions.has(sessionId) }

  deletionOf(accountId: string, sessionId: string): SessionDeletionReceipt | undefined {
    this.assertReadable()
    const receipt = this.deletions.get(sessionId)
    return receipt?.accountId === accountId ? receipt : undefined
  }

  pendingDeletions(): readonly [string, string][] {
    if (!this.readable) return []
    return [...this.deletions].flatMap(([id, row]): [string, string][] =>
      row.deletion === 'deleting' ? [[row.accountId, id]] : [])
  }

  beginDeletion(accountId: string, sessionId: string, allowed: () => boolean): Promise<boolean> {
    return this.mutate(async () => {
      const owner = this.record(accountId, sessionId)
      if (!owner || !allowed()) return false
      await this.persistDeletion(sessionId, { accountId, deletion: 'deleting', owner })
      this.owners.delete(sessionId)
      this.accounts.get(accountId)?.delete(sessionId)
      this.changed()
      return true
    })
  }

  restoreDeletion(accountId: string, sessionId: string): Promise<void> {
    return this.mutate(async () => {
      const receipt = this.deletionOf(accountId, sessionId)
      if (receipt?.deletion !== 'deleting' || !receipt.owner) throw unavailable()
      await this.persist(sessionId, receipt.owner)
      this.deletions.delete(sessionId)
      this.changed()
    })
  }

  finishDeletion(accountId: string, sessionId: string): Promise<void> {
    return this.mutate(async () => {
      if (this.deletionOf(accountId, sessionId)?.deletion !== 'deleting') throw unavailable()
      await this.persistDeletion(sessionId, { accountId, deletion: 'deleted' })
    })
  }

  private async persistDeletion(sessionId: string, receipt: SessionDeletionReceipt): Promise<void> {
    try { await this.unit.putRecord(table, sessionId, receipt) }
    catch (error) { this.fail(); throw error }
    this.deletions.set(sessionId, receipt)
  }

  shutdownQueue(sessionId: string): ShutdownQueue | undefined { return this.shutdownQueues.get(sessionId)?.queue }

  shutdownQueueEntries(): readonly ShutdownQueue[] { return [...this.shutdownQueues.values()].map(({ queue }) => queue) }

  recordShutdownQueue(queue: ShutdownQueue): Promise<void> {
    this.assertReadable()
    const owner = this.record(queue.accountId, queue.sessionId)
    if (!owner || owner.kind !== queue.kind || owner.workspaceId !== queue.workspaceId || owner.cwd !== queue.cwd) throw unavailable()
    // Begin the KV operation in the signal handler, before the provider starts closing.
    // A second regular stop can begin before deletion of the prior mark settles.
    // Use a different key so that deletion cannot remove the new queue snapshot.
    const write = this.unit.putRecord(shutdownTable, queue.sessionId + '-' + randomUUID(), queue)
    this.shutdownWrites.add(write)
    void write.then(() => this.shutdownWrites.delete(write), () => this.shutdownWrites.delete(write))
    return write
  }

  async forgetShutdownQueue(sessionId: string): Promise<void> {
    const stored = this.shutdownQueues.get(sessionId)
    if (stored === undefined) return
    await Promise.all(stored.keys.map(key => this.unit.deleteRecord(shutdownTable, key)))
    this.shutdownQueues.delete(sessionId)
  }

  close(): Promise<void> {
    if (this.closing === undefined) {
      this.closing = Promise.allSettled([this.tail, ...this.shutdownWrites]).then(() => this.unit.close())
      this.changed()
    }
    return this.closing
  }

  private get readable(): boolean { return !this.failed && this.closing === undefined && this.providerAvailable() }
  private assertReadable(): void { if (!this.readable) throw unavailable() }

  private ids(accountId: string): readonly string[] {
    return this.readable ? [...(this.accounts.get(accountId) ?? [])] : []
  }

  private index(sessionId: string, owner: SessionOwner): void {
    if (!owner.ready) return
    const ids = this.accounts.get(owner.accountId) ?? new Set<string>()
    ids.add(sessionId)
    this.accounts.set(owner.accountId, ids)
  }

  private async persist(sessionId: string, owner: SessionOwner): Promise<void> {
    try { await this.unit.putRecord(table, sessionId, owner) }
    catch (error) { this.fail(); throw error }
    this.owners.set(sessionId, owner)
    this.index(sessionId, owner)
  }

  private fail(): void {
    this.failed = true
    this.changed()
  }

  private mutate<T>(work: () => Promise<T>): Promise<T> {
    this.assertReadable()
    const result = this.tail.then(() => { this.assertReadable(); return work() })
    this.tail = result.then(() => {}, () => {})
    return result
  }
}

export interface Config { readonly backend: 'postgres' | 'mongodb' }
export const name = 'enterprise-session-state'
export const Config: z<Config> = z.object({
  backend: z.union([z.const('postgres'), z.const('mongodb')]).required(),
})

/** Mount before the SSH provider so first-use checks need no execution dependency. */
export async function apply(ctx: Context, config: Config): Promise<void> {
  const backendKey = storageBackendServiceKey(config.backend)
  await ctx.inject([backendKey, 'sessionPersistence'], async active => {
    const backend = active.get(backendKey) as StorageBackend
    const persistence = active.sessionPersistence
    const durability = sessionDurability(persistence)
    if (backend.kv === undefined || durability?.backend !== config.backend) throw unavailable()
    const providerAvailable = () => {
      const selected = sessionDurability(active.get('sessionPersistence'))
      return selected?.available === true && selected.generation === durability.generation
    }
    await durability.ready
    if (!providerAvailable()) throw unavailable()
    const emit = () => {
      try { active.emit(sessionOwnershipChanged) }
      catch { active.logger.warn('Could not refresh central session ownership observers') }
    }
    const directory = await CentralSessionDirectory.open(backend.kv, persistence, emit, providerAvailable)
    active.effect(() => () => directory.close(), 'central session ownership storage')
    active.provide(centralSessionDirectoryKey, directory)
    active.provide(sessionOwnershipKey, directory.projection())
    emit()
  })
}
