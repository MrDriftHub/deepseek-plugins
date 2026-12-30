/** Durable central workspace registration over the execution account's filesystem. */
import { randomUUID } from 'node:crypto'
import { posix } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {
  WorkspaceCreateValue, WorkspaceInsertSessionBeforeRequest, WorkspaceRenameRequest, WorkspaceView,
} from '@deepseek-ai/dsh-api-workspace-controller'
import type { FileSystem } from '@deepseek-ai/dsh-fs'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { KvFacet, KvUnit } from '@deepseek-ai/dsh-storage'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { WorkspaceId, workspaceRecord, type WorkspaceId as Id } from '@deepseek-ai/dsh-workspace'
import { executionFor } from '../execution/workspace-execution.js'
import type { ExecutionAccount } from '../execution/workspace-execution.js'
import { assertAccountId, assertAccountUsername } from '../account/policy.js'
import { EnvironmentError } from '../types.js'

type WorkspaceFilesystem = Pick<FileSystem, 'resolve' | 'processPath' | 'stat'>
type AccountKind = ExecutionAccount['kind']

export interface CentralWorkspaceAccess {
  /** The authenticated execution identity, including the deployment administrator binding. */
  readonly account: ExecutionAccount
  /** The provider in that account's execution scope, never the central host provider. */
  readonly fs: WorkspaceFilesystem
  /** Short-lived execution adapters may return the account scope after verification. */
  release?(): Promise<void>
}

export interface CentralWorkspaceOptions {
  /** Current authorized login identity, before any remote preparation takes place. */
  identity(accountId: string): ExecutionAccount
  execution(accountId: string, options?: { readonly prepareDefault?: boolean; readonly signal?: AbortSignal }): Promise<CentralWorkspaceAccess>
  /** Only this account's live sessions and durable headers count. */
  hasSessionHistory(accountId: string): Promise<boolean>
}

interface AccountWorkspaces {
  readonly kind: AccountKind
  readonly username: string
  readonly defaultWorkspaceId?: Id
  readonly items: readonly WorkspaceView[]
}

const table = 'accounts'
const unitName = 'dsh_central_workspaces'
export const workspaceOwnershipKey = 'platform.workspaceOwnership'
export const workspaceOwnershipChanged = 'platform/workspace-ownership-changed'

interface WorkspaceOwnershipChange {
  /** Absent when the entire projection becomes available or unavailable. */
  readonly accountId?: string
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    [workspaceOwnershipChanged](): void
  }
}

/** Trusted central consumers only, queried with the subject of a verified login. */
export interface WorkspaceOwnership {
  readonly accountScopedReads: boolean
  readonly accountScopedWrites: boolean
  ownsWorkspace(accountId: string, workspaceId: string): boolean
  workspaceIds(accountId: string): readonly string[]
  /** A specific workspace or the registered default for a verified account. */
  workspace(accountId: string, workspaceId?: string): WorkspaceView | undefined
  workspaceAt(accountId: string, path: string): WorkspaceView | undefined
  /** Resolve a stored job's canonical destination inside the central service. */
  accountAtWorkspace(path: string): string | undefined
  /** Durable account home; retained after workspace removal and account deletion for lifecycle owners. */
  accountHome(accountId: string): string | undefined
  /** Reserve the identity locally. The caller must still verify the home on its own SSH scope. */
  planAccountHome(accountId: string, signal?: AbortSignal): Promise<{ home: string; prepareDefault: boolean }>
  /** Bind and verify the authenticated execution identity without publishing a Workspace. */
  ensureAccountHome(accountId: string, signal?: AbortSignal): Promise<string>
}

function homeFor(account: ExecutionAccount): string {
  return '/home/' + assertAccountUsername(account.username)
}

function isWithin(home: string, path: string): boolean {
  if (!path.startsWith('/') || /[\\\0\r\n]/.test(path) || path !== posix.normalize(path)) return false
  const relative = posix.relative(home, path)
  return relative !== '..' && !relative.startsWith('../') && !posix.isAbsolute(relative)
}

function badPath(): never {
  throw new EnvironmentError('WORKSPACE_INVALID_PATH', 'Workspace must be a directory in the current execution account')
}

function badStore(): never {
  throw new EnvironmentError('WORKSPACE_STORE_CORRUPT', 'The central workspace registration is invalid')
}

function clone(workspace: WorkspaceView): WorkspaceView {
  return { ...workspace, sessionIds: [...workspace.sessionIds] }
}

function workspaceNotFound(workspaceId: Id): never {
  throw new RemoteError('workspace/not-found', 'The workspace could not be found', { workspaceId })
}

function moveBefore<T>(items: readonly T[], item: T, anchor: T | undefined): readonly T[] {
  if (item === anchor) return items
  const remaining = items.filter(candidate => candidate !== item)
  const index = anchor === undefined ? remaining.length : remaining.indexOf(anchor)
  const next = [...remaining.slice(0, index), item, ...remaining.slice(index)]
  return next.every((candidate, position) => candidate === items[position]) ? items : next
}

export function orderedWorkspaceSessions(workspace: WorkspaceView, known: readonly SessionId[]): readonly SessionId[] {
  const remaining = new Set(known)
  const remembered = workspace.sessionIds.filter(id => remaining.delete(id))
  return [...remaining, ...remembered]
}

function parseAccount(accountId: string, input: unknown): AccountWorkspaces {
  if (!input || typeof input !== 'object') badStore()
  const raw = input as Record<string, unknown>
  const kind = raw.kind
  if (kind !== 'member' && kind !== 'deployment-administrator') badStore()
  let username: string
  try { username = assertAccountUsername(raw.username as string) } catch { badStore() }
  if (username === 'root') badStore()
  const home = homeFor({ accountId, kind, username })
  if (!Array.isArray(raw.items)) badStore()
  const ids = new Set<string>()
  const paths = new Set<string>()
  const items = raw.items.map(item => {
    const record = workspaceRecord.safeParse(item)
    if (!record.success || !isWithin(home, record.data.path) || paths.has(record.data.path)) badStore()
    const { workspaceId } = item as Record<string, unknown>
    if (typeof workspaceId !== 'string' || workspaceId === '' || ids.has(workspaceId)) badStore()
    ids.add(workspaceId)
    paths.add(record.data.path)
    return { workspaceId: WorkspaceId(workspaceId), ...record.data }
  })
  const defaultId = raw.defaultWorkspaceId
  if (defaultId === undefined) return { kind, username, items }
  if (typeof defaultId !== 'string' || defaultId === '') badStore()
  const defaultRow = items.find(row => row.workspaceId === defaultId)
  if (defaultRow !== undefined && defaultRow.path !== home + '/default') badStore()
  return { kind, username, defaultWorkspaceId: WorkspaceId(defaultId), items }
}

/**
 * Single writer over the central storage provider. Records are committed before
 * becoming visible to reads or Remote authorization. Pass account IDs from an
 * admitted Peer; the registry cannot authenticate an arbitrary caller.
 */
export class CentralWorkspaces {
  private tail: Promise<void> = Promise.resolve()
  private failed = false
  private closing?: Promise<void>
  private readonly listeners = new Set<(change: WorkspaceOwnershipChange) => void>()

  private constructor(
    private readonly unit: KvUnit,
    private readonly options: CentralWorkspaceOptions,
    private readonly accounts: Map<string, AccountWorkspaces>,
  ) {}

  static async open(facet: KvFacet, options: CentralWorkspaceOptions): Promise<CentralWorkspaces> {
    const unit = await facet.open({ name: unitName, version: 1, tables: [table], hasGlobal: false, layout: 'per-record' })
    try {
      const { tables } = await unit.loadAll()
      const accounts = new Map<string, AccountWorkspaces>()
      const workspaceIds = new Set<Id>()
      const usernames = new Set<string>()
      for (const [account, record] of Object.entries(tables[table] ?? {})) {
        const accountId = assertAccountId(account)
        const state = parseAccount(accountId, record)
        if (usernames.has(state.username)) badStore()
        usernames.add(state.username)
        for (const { workspaceId } of state.items) {
          if (workspaceIds.has(workspaceId)) badStore()
          workspaceIds.add(workspaceId)
        }
        accounts.set(accountId, state)
      }
      return new CentralWorkspaces(unit, options, accounts)
    } catch (error) {
      try { await unit.close() }
      catch (cleanup) { throw new AggregateError([error, cleanup], 'Central workspace storage setup and cleanup failed') }
      throw error
    }
  }

  list(accountId: string): readonly WorkspaceView[] {
    this.ensureReadable()
    return this.accounts.get(assertAccountId(accountId))?.items.map(clone) ?? []
  }

  get(accountId: string, workspaceId: string): WorkspaceView | undefined {
    this.ensureReadable()
    const record = this.accounts.get(assertAccountId(accountId))?.items.find(item => item.workspaceId === workspaceId)
    return record === undefined ? undefined : clone(record)
  }

  /** The index is synchronous so a Remote resource policy can deny before dispatch. */
  ownsWorkspace(accountId: string, workspaceId: string): boolean {
    if (this.failed || this.closing !== undefined) return false
    return this.accounts.get(accountId)?.items.some(item => item.workspaceId === workspaceId) ?? false
  }

  workspaceIds(accountId: string): readonly Id[] {
    if (this.failed || this.closing !== undefined) return []
    return this.accounts.get(accountId)?.items.map(item => item.workspaceId) ?? []
  }

  /** The state carries only account-scoped ownership facts. */
  publishOwnership(ctx: Context, accountScopedWrites = false): () => void {
    return ctx.effect(() => {
      let active = true
      const registry = this
      const state: WorkspaceOwnership = Object.freeze({
        get accountScopedReads() { return active && !registry.failed && registry.closing === undefined },
        get accountScopedWrites() {
          return accountScopedWrites && state.accountScopedReads && !!executionFor(ctx)
        },
        ownsWorkspace: (accountId: string, workspaceId: string) => active && this.ownsWorkspace(accountId, workspaceId),
        workspaceIds: (accountId: string) => active ? this.workspaceIds(accountId) : [],
        accountHome: (accountId: string) => {
          if (!active || this.failed || this.closing !== undefined) return
          const account = this.accounts.get(accountId)
          return account === undefined ? undefined : homeFor({ accountId, ...account })
        },
        planAccountHome: async (accountId: string, signal?: AbortSignal) => {
          if (!state.accountScopedWrites) throw new EnvironmentError('WORKSPACE_ACCESS_REVOKED', 'Account home preparation is unavailable')
          const identity = await this.bindIdentity(accountId, signal)
          const prepareDefault = await this.needsDefault(accountId)
          signal?.throwIfAborted()
          if (!state.accountScopedWrites || state.accountHome(accountId) !== homeFor(identity)) {
            throw new EnvironmentError('WORKSPACE_ACCESS_REVOKED', 'Account home preparation is unavailable')
          }
          return { home: homeFor(identity), prepareDefault }
        },
        ensureAccountHome: async (accountId: string, signal?: AbortSignal) => {
          if (!state.accountScopedWrites) throw new EnvironmentError('WORKSPACE_ACCESS_REVOKED', 'Account home preparation is unavailable')
          const prepareDefault = await this.needsDefault(accountId)
          return this.withAccess(accountId, { signal, prepareDefault }, async ({ account }) => {
            signal?.throwIfAborted()
            if (!active) throw new EnvironmentError('WORKSPACE_ACCESS_REVOKED', 'Account home preparation is unavailable')
            return homeFor(account)
          })
        },
        workspace: (accountId: string, workspaceId?: string) => {
          if (!active || this.failed || this.closing !== undefined) return
          const id = workspaceId ?? this.accounts.get(accountId)?.defaultWorkspaceId
          return id === undefined ? undefined : this.get(accountId, id)
        },
        workspaceAt: (accountId: string, path: string) => {
          if (!active || this.failed || this.closing !== undefined) return
          return this.list(accountId).find(item => item.path === path)
        },
        accountAtWorkspace: (path: string) => {
          if (!active || this.failed || this.closing !== undefined) return
          let owner: string | undefined
          for (const [accountId, state] of this.accounts) {
            if (!state.items.some(item => item.path === path)) continue
            if (owner !== undefined) return
            owner = accountId
          }
          return owner
        },
      })
      const unpublish = ctx.provide(workspaceOwnershipKey, state)
      const notify = () => {
        try { ctx.emit(workspaceOwnershipChanged) }
        catch { /* Extension listeners cannot reverse a committed workspace write. */ }
      }
      const unsubscribe = this.onChange(notify)
      notify()
      return () => {
        active = false
        unsubscribe()
        unpublish()
        notify()
      }
    }, 'central workspace ownership')
  }

  /** Subscribe to durable writes and readiness changes for reconnect-safe feeds. */
  onChange(listener: (change: WorkspaceOwnershipChange) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  async resolveByPath(accountId: string, input: string, signal?: AbortSignal): Promise<WorkspaceView | undefined> {
    const path = await this.withAccess(accountId, { signal }, ({ account, fs }) => this.resolveDirectory(account, fs, input, signal))
    return this.list(accountId).find(item => item.path === path)
  }

  async create(accountId: string, input: string, signal?: AbortSignal): Promise<WorkspaceCreateValue> {
    const { account, path } = await this.withAccess(accountId, { signal }, async ({ account, fs }) => ({
      account, path: await this.resolveDirectory(account, fs, input, signal),
    }))
    return this.mutate(async () => {
      signal?.throwIfAborted()
      const state = this.stateFor(account)
      const existing = state.items.find(item => item.path === path)
      if (existing !== undefined) return { workspace: clone(existing), created: false }
      const workspace = this.newWorkspace(path)
      await this.persist(accountId, { ...state, items: [workspace, ...state.items] })
      return { workspace: clone(workspace), created: true }
    })
  }

  /** The execution provisioner prepares exactly this directory before opening the SSH provider. */
  async initializeDefault(accountId: string, signal?: AbortSignal): Promise<WorkspaceView | undefined> {
    this.ensureReadable()
    assertAccountId(accountId)
    const existing = this.accounts.get(accountId)
    if (existing?.defaultWorkspaceId !== undefined) return this.get(accountId, existing.defaultWorkspaceId)
    if (existing?.items.length || await this.options.hasSessionHistory(accountId)) return
    const { account, path } = await this.withAccess(accountId, { prepareDefault: true, signal }, async ({ account, fs }) => {
      const expected = homeFor(account) + '/default'
      const path = await this.resolveDirectory(account, fs, expected, signal)
      // A symlink must not silently redirect the first workspace, even within this home.
      if (path !== expected) badPath()
      return { account, path }
    })
    return this.mutate(async () => {
      signal?.throwIfAborted()
      const state = this.stateFor(account)
      if (state.defaultWorkspaceId !== undefined) {
        const found = state.items.find(item => item.workspaceId === state.defaultWorkspaceId)
        return found === undefined ? undefined : clone(found)
      }
      if (state.items.length > 0 || await this.options.hasSessionHistory(accountId)) return
      signal?.throwIfAborted()
      const workspace = { ...this.newWorkspace(path), title: account.username }
      await this.persist(accountId, { ...state, defaultWorkspaceId: workspace.workspaceId, items: [workspace] })
      return clone(workspace)
    })
  }

  rename(accountId: string, request: WorkspaceRenameRequest, permit: () => void): Promise<WorkspaceView> {
    const title = request.title.trim()
    if (title === '') throw new RemoteError('gateway/bad-request', 'Workspace rename requires a non-blank title', {})
    return this.updateWorkspace(accountId, request.workspaceId, permit, (workspace, state) => {
      if (title === workspace.title) return workspace
      if (state.items.some(item => item.title === title && item !== workspace)) {
        throw new RemoteError('workspace/name-conflict', 'The workspace name is already in use', { name: title })
      }
      return { ...workspace, title }
    })
  }

  insertBefore(accountId: string, id: Id, beforeId: Id | undefined, permit: () => void): Promise<readonly Id[]> {
    return this.mutate(async () => {
      permit()
      const state = this.accounts.get(assertAccountId(accountId))
      if (state === undefined) return workspaceNotFound(id)
      const items = state.items
      const moved = items.find(item => item.workspaceId === id) ?? workspaceNotFound(id)
      const anchor = beforeId === undefined ? undefined : items.find(item => item.workspaceId === beforeId) ?? workspaceNotFound(beforeId)
      const reordered = moveBefore(items, moved, anchor)
      if (reordered !== items) await this.persist(accountId, { ...state, items: reordered })
      return reordered.map(item => item.workspaceId)
    })
  }

  insertSessionBefore(
    accountId: string, request: WorkspaceInsertSessionBeforeRequest, knownSessions: (workspace: WorkspaceView) => readonly SessionId[],
    permit: () => void,
  ): Promise<WorkspaceView> {
    const { workspaceId, sessionId, beforeSessionId } = request
    return this.updateWorkspace(accountId, workspaceId, permit, workspace => {
      const ids = orderedWorkspaceSessions(workspace, knownSessions(workspace))
      if (!ids.includes(sessionId) || (beforeSessionId !== undefined && !ids.includes(beforeSessionId))) {
        throw new RemoteError('workspace/move-invalid', 'Both sessions must belong to the workspace', request)
      }
      const sessionIds = moveBefore(ids, sessionId, beforeSessionId)
      return sessionIds === ids ? workspace : { ...workspace, sessionIds }
    })
  }

  /** Prune a deleted conversation from the owning account's manual order. */
  forgetSession(accountId: string, sessionId: SessionId): Promise<void> {
    return this.mutate(async () => {
      const state = this.accounts.get(assertAccountId(accountId))
      if (state === undefined || !state.items.some(item => item.sessionIds.includes(sessionId))) return
      const items = state.items.map(item => item.sessionIds.includes(sessionId)
        ? { ...item, sessionIds: item.sessionIds.filter(id => id !== sessionId) }
        : item)
      await this.persist(accountId, { ...state, items })
    })
  }

  /** Removing a registration preserves its directory, Sessions, and first-use marker. */
  delete(accountId: string, workspaceId: string, permit?: () => void): Promise<boolean> {
    assertAccountId(accountId)
    return this.mutate(async () => {
      permit?.()
      const state = this.accounts.get(accountId)
      if (state === undefined || !state.items.some(item => item.workspaceId === workspaceId)) return false
      await this.persist(accountId, { ...state, items: state.items.filter(item => item.workspaceId !== workspaceId) })
      return true
    })
  }

  private updateWorkspace(
    accountId: string, workspaceId: Id, permit: () => void,
    update: (workspace: WorkspaceView, state: AccountWorkspaces) => WorkspaceView,
  ): Promise<WorkspaceView> {
    return this.mutate(async () => {
      permit()
      const state = this.accounts.get(assertAccountId(accountId))
      if (state === undefined) return workspaceNotFound(workspaceId)
      const workspace = state.items.find(item => item.workspaceId === workspaceId) ?? workspaceNotFound(workspaceId)
      const patch = update(workspace, state)
      if (patch === workspace) return clone(workspace)
      const updated = { ...patch, updatedAt: new Date().toISOString() }
      await this.persist(accountId, { ...state, items: state.items.map(item => item === workspace ? updated : item) })
      return clone(updated)
    })
  }

  close(): Promise<void> {
    if (this.closing === undefined) {
      this.closing = this.tail.then(() => this.unit.close())
      this.notify({})
    }
    return this.closing
  }

  private async needsDefault(accountId: string): Promise<boolean> {
    const existing = this.accounts.get(assertAccountId(accountId))
    return !existing?.defaultWorkspaceId && !existing?.items.length && !await this.options.hasSessionHistory(accountId)
  }

  private bindIdentity(accountId: string, signal?: AbortSignal): Promise<ExecutionAccount> {
    return this.mutate(async () => {
      signal?.throwIfAborted()
      const identity = this.options.identity(assertAccountId(accountId))
      if (identity.accountId !== accountId) throw new EnvironmentError('EXECUTION_ACCOUNT_MISMATCH', 'Workspace identity belongs to another account')
      const state = this.stateFor(identity)
      if (!this.accounts.has(accountId)) await this.persist(accountId, state)
      return identity
    })
  }

  private async withAccess<T>(
    accountId: string,
    options: { readonly prepareDefault?: boolean; readonly signal?: AbortSignal },
    use: (access: CentralWorkspaceAccess) => Promise<T>,
  ): Promise<T> {
    await this.bindIdentity(accountId, options.signal)
    const access = await this.options.execution(assertAccountId(accountId), options)
    try {
      if (access.account.accountId !== accountId) {
        throw new EnvironmentError('EXECUTION_ACCOUNT_MISMATCH', 'Workspace execution belongs to another account')
      }
      this.stateFor(access.account)
      return await use(access)
    } finally {
      await access.release?.()
    }
  }

  private stateFor(account: ExecutionAccount): AccountWorkspaces {
    const state = this.accounts.get(account.accountId)
    const username = assertAccountUsername(account.username)
    const mismatch = state !== undefined
      ? state.kind !== account.kind || state.username !== username
      : [...this.accounts.values()].some(other => other.username === username)
    if (username === 'root' || mismatch) {
      throw new EnvironmentError('EXECUTION_ACCOUNT_MISMATCH', 'Workspace storage belongs to another execution identity')
    }
    return state ?? { kind: account.kind, username, items: [] }
  }

  private async resolveDirectory(
    account: ExecutionAccount, fs: WorkspaceFilesystem, input: string, signal?: AbortSignal,
  ): Promise<string> {
    signal?.throwIfAborted()
    const home = homeFor(account)
    if (!input.startsWith('/') || /[\\\0\r\n]/.test(input) || input.split('/').includes('..')
      || !isWithin(home, posix.normalize(input))) badPath()
    const target = await fs.resolve(input, { signal })
    const path = fs.processPath(target)
    if (!isWithin(home, path) || (await fs.stat(target, signal))?.type !== 'directory') badPath()
    signal?.throwIfAborted()
    return path
  }

  private newWorkspace(path: string): WorkspaceView {
    const now = new Date().toISOString()
    return {
      workspaceId: WorkspaceId(randomUUID()), path, title: posix.basename(path),
      sessionIds: [], createdAt: now, updatedAt: now,
    }
  }

  private async persist(accountId: string, state: AccountWorkspaces): Promise<void> {
    try {
      await this.unit.putRecord(table, accountId, state)
    } catch (error) {
      // A transport failure can arrive after a durable write. Reopen the
      // provider before using this ownership snapshot or overwriting it.
      this.failed = true
      this.notify({})
      throw error
    }
    this.accounts.set(accountId, state)
    this.notify({ accountId })
  }

  private notify(change: WorkspaceOwnershipChange): void {
    for (const listener of this.listeners) listener(change)
  }

  private ensureReadable(): void {
    if (this.failed || this.closing !== undefined) {
      throw new EnvironmentError('WORKSPACE_STORE_UNAVAILABLE', 'Central workspace storage must be reopened')
    }
  }

  private async mutate<T>(operation: () => Promise<T>): Promise<T> {
    this.ensureReadable()
    const result = this.tail.then(() => {
      this.ensureReadable()
      return operation()
    })
    this.tail = result.then(() => {}, () => {})
    return result
  }
}
