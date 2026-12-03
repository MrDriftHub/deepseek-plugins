import type { Context } from '@deepseek-ai/cordis'
import { storageBackendServiceKey, type KvFacet, type KvUnit, type StorageBackend } from '@deepseek-ai/dsh-storage'
import z from '@deepseek-ai/schemastery'
import { accountExecutionDrainKey, type AccountExecutionDrain } from './account-executions.js'
import { memberHomeArchiveKey, type MemberHomeArchive } from './member-home-archive.js'
import { assertAccountId } from './policy.js'
import { EnvironmentError } from './types.js'

const lifecycleKey = 'platform.accountLifecycle.v1'
const lifecycleChanged = 'platform/account-lifecycle-changed'
const table = 'archives'
const retentionMs = 30 * 24 * 60 * 60 * 1000
const tickMs = 30_000

declare module '@deepseek-ai/cordis' {
  interface Events { [lifecycleChanged](): void }
}

interface Deletion {
  readonly accountId: string
  readonly revision: number
}

interface LifecycleState {
  readonly kind: 'deployment-administrator' | 'member'
  readonly status: 'active' | 'disabled' | 'deleted'
  readonly revision: number
}

interface AccountLifecycleV1 {
  readonly version: 1
  state(accountId: string): LifecycleState | undefined
  deletions(): readonly Deletion[]
}

type Receipt = {
  readonly revision: number
  readonly status: 'absent' | 'purged'
} | {
  readonly revision: number
  readonly status: 'archived'
  readonly archivedAt: number
  readonly digest: string
}

export interface Config { readonly backend: 'postgres' | 'mongodb' }
export const name = 'account-lifecycle'
export const inject = [lifecycleKey, accountExecutionDrainKey]
export const Config: z<Config> = z.object({
  backend: z.union([z.const('postgres'), z.const('mongodb')]).required(),
})

function receiptOf(value: unknown): Receipt {
  if (value === null || typeof value !== 'object') throw invalidReceipt()
  const { revision, status, archivedAt, digest } = value as Record<string, unknown>
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1) throw invalidReceipt()
  if (status === 'absent' || status === 'purged') return { revision, status }
  if (status !== 'archived' || typeof archivedAt !== 'number' || !Number.isSafeInteger(archivedAt) || archivedAt < 0
    || typeof digest !== 'string' || !/^[0-9a-f]{64}$/u.test(digest)) throw invalidReceipt()
  return { revision, status, archivedAt, digest }
}

function invalidReceipt(): EnvironmentError {
  return new EnvironmentError('ACCOUNT_ARCHIVE_RECEIPT_INVALID', 'The central archive receipt could not be validated')
}

/** Auth tombstones are the durable work queue. Only completed effects get receipts. */
export class AccountLifecycle {
  constructor(
    private readonly unit: KvUnit,
    private readonly receipts: Map<string, Receipt>,
    private readonly authority: AccountLifecycleV1,
    private readonly executions: AccountExecutionDrain,
    private readonly administratorId: string,
    private readonly now: () => number,
  ) {}

  static async open(facet: KvFacet, authority: AccountLifecycleV1, executions: AccountExecutionDrain,
    administratorId: string, now: () => number = Date.now): Promise<AccountLifecycle> {
    const id = assertAccountId(administratorId)
    if (authority.version !== 1 || authority.state(id)?.kind !== 'deployment-administrator') {
      throw new EnvironmentError('ARCHIVE_ADMISSION_UNAVAILABLE', 'The deployment administrator binding is unavailable')
    }
    const unit = await facet.open({ name: 'dsh_central_account_archives', version: 1, tables: [table], hasGlobal: false, layout: 'per-record' })
    try {
      const { tables } = await unit.loadAll()
      const receipts = new Map(Object.entries(tables[table] ?? {}).map(([key, value]) => [assertAccountId(key), receiptOf(value)]))
      return new AccountLifecycle(unit, receipts, authority, executions, id, now)
    } catch (error) {
      await unit.close()
      throw error
    }
  }

  async stopRevokedExecutions(): Promise<void> {
    const stopping = this.executions.activeAccounts().filter(id => {
      const state = this.authority.state(id)
      return state?.status === 'disabled' || state?.status === 'deleted'
    })
    await Promise.all(stopping.map(id => this.executions.drain(id)))
  }

  async reconcile(archive: MemberHomeArchive, signal: AbortSignal, failed: () => void): Promise<void> {
    for (const deletion of this.authority.deletions()) {
      signal.throwIfAborted()
      if (!this.admits(deletion)) continue
      try {
        await this.reconcileDeletion(deletion, archive, signal)
      } catch {
        if (!signal.aborted) failed()
      }
    }
  }

  close(): Promise<void> { return this.unit.close() }

  private admits({ accountId, revision }: Deletion): boolean {
    if (accountId === this.administratorId || this.authority.state(this.administratorId)?.kind !== 'deployment-administrator') return false
    const state = this.authority.state(accountId)
    return state?.kind === 'member' && state.status === 'deleted' && state.revision === revision
  }

  private async reconcileDeletion(deletion: Deletion, archive: MemberHomeArchive, signal: AbortSignal): Promise<void> {
    const { accountId, revision } = deletion
    assertAccountId(accountId)
    const permit = () => {
      signal.throwIfAborted()
      if (!this.admits(deletion)) throw new EnvironmentError('ARCHIVE_ADMISSION_REVOKED', 'The account deletion could not be verified')
    }
    const receipt = this.receipts.get(accountId)
    if (receipt?.revision === revision && receipt.status !== 'archived') return
    if (receipt !== undefined && receipt.revision !== revision) throw invalidReceipt()
    permit()
    if (receipt === undefined) {
      await this.executions.drain(accountId)
      permit()
      const digest = await archive.archive(accountId, revision, permit, signal)
      permit()
      await this.save(accountId, digest === null ? { revision, status: 'absent' }
        : { revision, status: 'archived', archivedAt: this.now(), digest })
      return
    }
    if (receipt.status === 'archived' && this.now() - receipt.archivedAt >= retentionMs) {
      await archive.purge(accountId, revision, receipt.digest, permit, signal)
      permit()
      await this.save(accountId, { revision, status: 'purged' })
    }
  }

  private async save(accountId: string, receipt: Receipt): Promise<void> {
    await this.unit.putRecord(table, accountId, receipt)
    this.receipts.set(accountId, receipt)
  }
}

export async function apply(ctx: Context, config: Config): Promise<void> {
  const backendKey = storageBackendServiceKey(config.backend)
  await ctx.inject([backendKey], async active => {
    const backend = active.get(backendKey) as StorageBackend
    const administratorId = process.env.DSH_AUTH_DEPLOYMENT_ADMIN_ID
    const authority = active.get(lifecycleKey) as AccountLifecycleV1
    const execution = active.get(accountExecutionDrainKey) as AccountExecutionDrain
    if (backend.kv === undefined || administratorId === undefined) {
      throw new EnvironmentError('ARCHIVE_ADMISSION_UNAVAILABLE', 'Account lifecycle requires a central backend and deployment administrator')
    }
    const lifecycle = await AccountLifecycle.open(backend.kv, authority, execution, administratorId)
    const lifetime = new AbortController()
    let job: Promise<void> | undefined
    const stopping = new Set<Promise<void>>()
    const refresh = () => {
      if (lifetime.signal.aborted) return
      const stop = lifecycle.stopRevokedExecutions().catch(() => active.logger.warn('Account execution teardown is incomplete'))
      stopping.add(stop)
      void stop.finally(() => { stopping.delete(stop) })
      const archive = active.get(memberHomeArchiveKey) as MemberHomeArchive | undefined
      if (archive === undefined || job !== undefined) return
      job = lifecycle.reconcile(archive, lifetime.signal, () => active.logger.warn('A verified member archive needs another attempt'))
        .catch(() => { if (!lifetime.signal.aborted) active.logger.warn('Could not reconcile member archives') })
        .finally(() => { job = undefined })
    }
    active.effect(() => {
      const unsubscribe = active.on(lifecycleChanged, refresh)
      const timer = setInterval(refresh, tickMs).unref()
      refresh()
      return async () => {
        lifetime.abort()
        clearInterval(timer)
        unsubscribe()
        await Promise.allSettled([...stopping, job])
        await lifecycle.close()
      }
    }, 'central account lifecycle')
  })
}
