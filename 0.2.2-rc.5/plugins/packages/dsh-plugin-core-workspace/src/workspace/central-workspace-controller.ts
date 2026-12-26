/** Account-bound workspace commands and feed on DSH's published Workspace Remote. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-gateway'
import type {} from '@deepseek-ai/dsh-api-remote-access'
import {
  WorkspaceController,
  type WorkspaceBaseline, type WorkspaceCreateRequest, type WorkspaceCreateValue, type WorkspaceFollowFrame,
  type WorkspaceArchiveSessionRequest, type WorkspaceArchiveValue, type WorkspaceDeleteRequest, type WorkspaceDeleteValue,
  type WorkspaceInsertBeforeRequest, type WorkspaceInsertSessionBeforeRequest, type WorkspaceOrderValue,
  type WorkspacePinSessionRequest, type WorkspacePinValue, type WorkspaceRenameRequest,
  type WorkspaceUnarchiveSessionRequest, type WorkspaceUnpinSessionRequest, type WorkspaceValue, type WorkspaceView,
} from '@deepseek-ai/dsh-api-workspace-controller'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { WorkspacePersistenceV1 } from '../contracts/persistence.js'
import { RemoteError, type PeerScope } from '@deepseek-ai/dsh-typert-protocol'
import { mountAccountDirectoryPicker } from './account-directory-picker.js'
import { centralSessionDirectoryKey, sessionOwnershipChanged, sessionOwnershipKey, type CentralSessionDirectory, type SessionOwnership } from '../session/central-session-state.js'
import { CentralWorkspaces, orderedWorkspaceSessions, type CentralWorkspaceOptions } from './central-workspaces.js'
import { EnvironmentError } from '../types.js'
import { workspaceExecutionKey, executionFor } from '../execution/workspace-execution.js'
import { recordWorkspace, workspaceFailure } from '../account/audit.js'

export {
  workspaceOwnershipChanged, workspaceOwnershipKey,
  type CentralWorkspaceOptions, type WorkspaceOwnership,
} from './central-workspaces.js'

/** Account-only ordering projection for the session controller. */
export const workspaceSessionOrderKey = 'enterpriseWorkspaceSessionOrder'
const directoryPickerAvailability = 'platform.directoryPickerAvailability'

interface AccountAuthority {
  identityOf(peer: PeerScope): { readonly user: { readonly id: string } } | undefined
}

function deny(method: string, reason: string): never {
  throw new RemoteError('remote-access/denied', 'The workspace operation is not available for this connection', {
    action: 'workspace/' + method,
    reason,
  })
}

function identity(ctx: Context, peer: PeerScope): string | undefined {
  const authority = ctx.get('userAuth') as AccountAuthority | undefined
  if (String(peer.principal.kind) !== 'dshAccount' || peer.signal.aborted) return
  return authority?.identityOf(peer)?.user.id
}

function projectError(error: unknown, path?: string): never {
  if (error instanceof EnvironmentError && error.code === 'WORKSPACE_INVALID_PATH' && path !== undefined) {
    throw new RemoteError('workspace/invalid-path', 'Choose a directory in your own execution account', { path })
  }
  if (error instanceof RemoteError) throw error
  throw new RemoteError('gateway/internal', 'Workspace service is temporarily unavailable', {}, { cause: error })
}

class AccountWorkspaceController extends WorkspaceController {
  private readonly lifetime = new AbortController()

  constructor(ctx: Context, private readonly registry: CentralWorkspaces) {
    super(ctx)
    ctx.effect(() => () => this.lifetime.abort(), 'account workspace connections')
  }

  override async create(request: WorkspaceCreateRequest): Promise<WorkspaceCreateValue> {
    const { accountId, cancellation, permit } = this.current()
    try {
      const value = await this.registry.create(accountId, request.path, cancellation)
      permit()
      return { ...value, workspace: this.workspaceView(accountId, value.workspace) }
    } catch (error) {
      return projectError(error, request.path)
    }
  }

  override async initializeDefault(signal: AbortSignal): Promise<WorkspaceValue | undefined> {
    const { accountId, cancellation, permit } = this.current(signal)
    try {
      const workspace = await this.registry.initializeDefault(accountId, cancellation)
      permit()
      return workspace === undefined ? undefined : { workspace: this.workspaceView(accountId, workspace) }
    } catch (error) {
      return projectError(error)
    }
  }

  override async *follow(signal: AbortSignal): AsyncIterable<WorkspaceFollowFrame> {
    const { accountId, cancellation, permit } = this.current(signal)
    const sessionSets = () => this.ctx.workspaceRegistry
    const sessionState = () => JSON.stringify([
      this.sessionOwnership?.sessionIds(accountId) ?? [],
      this.ownSessions(accountId, sessionSets().archivedSessionIds),
      this.ownSessions(accountId, sessionSets().pinnedSessionIds),
    ])
    const baseline = (): WorkspaceBaseline => {
      permit()
      const items = this.registry.list(accountId).filter(item =>
        this.ctx.remoteAccess.allows({ kind: 'workspace', id: item.workspaceId }),
      ).map(item => this.workspaceView(accountId, item))
      return {
        items,
        archivedSessionIds: this.ownSessions(accountId, sessionSets().archivedSessionIds),
        pinnedSessionIds: this.ownSessions(accountId, sessionSets().pinnedSessionIds),
      }
    }
    let changed = false
    let wake: (() => void) | undefined
    let includedSessions = sessionState()
    const markChanged = () => { changed = true; wake?.() }
    const unsubscribe = this.registry.onChange(change => {
      if (change.accountId !== undefined && change.accountId !== accountId) return
      markChanged()
    })
    const syncSessions = () => {
      const state = sessionState()
      if (state === includedSessions) return
      includedSessions = state
      markChanged()
    }
    const unsubscribeSessions = this.ctx.on(sessionOwnershipChanged, syncSessions)
    let pending: ReturnType<typeof setImmediate> | undefined
    const unsubscribePresentation = this.ctx.on('domain/changed', change => {
      if (change.domain !== 'workspace' || pending !== undefined) return
      // WorkspaceRegistry publishes its committed view after the domain event.
      pending = setImmediate(() => { pending = undefined; if (!cancellation.aborted) syncSessions() })
    })
    const onAbort = () => wake?.()
    cancellation.addEventListener('abort', onAbort, { once: true })
    try {
      yield { type: 'baseline', value: baseline() }
      while (!cancellation.aborted) {
        if (!changed) {
          await new Promise<void>(resolve => { wake = resolve })
          wake = undefined
        }
        if (cancellation.aborted) return
        changed = false
        yield { type: 'replace', value: baseline() }
      }
    } catch (error) {
      projectError(error)
    } finally {
      cancellation.removeEventListener('abort', onAbort)
      unsubscribe()
      unsubscribeSessions()
      unsubscribePresentation()
      if (pending !== undefined) clearImmediate(pending)
    }
  }

  override rename(request: WorkspaceRenameRequest): Promise<WorkspaceValue> {
    return this.command(async ({ accountId, permit }) => ({
      workspace: this.workspaceView(accountId, await this.registry.rename(accountId, request, permit)),
    }))
  }

  override delete({ workspaceId }: WorkspaceDeleteRequest): Promise<WorkspaceDeleteValue> {
    return this.command(async ({ accountId, permit }) => {
      if (!await this.registry.delete(accountId, workspaceId, permit)) {
        throw new RemoteError('workspace/not-found', 'The workspace could not be found', { workspaceId })
      }
      return { deleted: true }
    })
  }

  override insertBefore({ workspaceId, beforeWorkspaceId }: WorkspaceInsertBeforeRequest): Promise<WorkspaceOrderValue> {
    return this.command(async ({ accountId, permit }) => ({
      workspaceIds: await this.registry.insertBefore(accountId, workspaceId, beforeWorkspaceId, permit),
    }))
  }

  override insertSessionBefore(request: WorkspaceInsertSessionBeforeRequest): Promise<WorkspaceValue> {
    return this.command(async ({ accountId, permit }) => {
      const workspace = await this.registry.insertSessionBefore(accountId, request, item => this.sessionsIn(accountId, item), permit)
      return { workspace: this.workspaceView(accountId, workspace) }
    })
  }

  override async archiveSession(request: WorkspaceArchiveSessionRequest): Promise<WorkspaceArchiveValue> {
    const archivedSessionIds = await this.changeSessionSet(request.sessionId,
      async () => (await super.archiveSession(request)).archivedSessionIds, 'session.archive')
    return { archivedSessionIds }
  }

  override async unarchiveSession(request: WorkspaceUnarchiveSessionRequest): Promise<WorkspaceArchiveValue> {
    const archivedSessionIds = await this.changeSessionSet(request.sessionId,
      async () => (await super.unarchiveSession(request)).archivedSessionIds, 'session.unarchive')
    return { archivedSessionIds }
  }

  override async pinSession(request: WorkspacePinSessionRequest): Promise<WorkspacePinValue> {
    const pinnedSessionIds = await this.changeSessionSet(request.sessionId, async () => (await super.pinSession(request)).pinnedSessionIds)
    return { pinnedSessionIds }
  }

  override async unpinSession(request: WorkspaceUnpinSessionRequest): Promise<WorkspacePinValue> {
    const pinnedSessionIds = await this.changeSessionSet(request.sessionId, async () => (await super.unpinSession(request)).pinnedSessionIds)
    return { pinnedSessionIds }
  }

  private async changeSessionSet(sessionId: SessionId, change: () => Promise<readonly SessionId[]>,
    action?: 'session.archive' | 'session.unarchive'): Promise<readonly SessionId[]> {
    let actorId: string | undefined
    try {
      const result = await this.command(async ({ accountId, method, permit }) => {
        actorId = accountId
        const operation = async () => {
          permit()
          if (!this.sessionOwnership?.ownsSession(accountId, sessionId)) deny(method, 'session-not-owned')
          return this.ownSessions(accountId, await change())
        }
        const directory = this.ctx.get(centralSessionDirectoryKey) as CentralSessionDirectory | undefined
        return directory ? directory.withLifecycle(sessionId, operation) : operation()
      })
      if (action) recordWorkspace(this.ctx, { action, actorId, targetId: sessionId, source: 'RPC', outcome: 'success' })
      return result
    } catch (error) {
      if (action) recordWorkspace(this.ctx, { action, actorId: actorId ?? 'anonymous', targetId: sessionId, source: 'RPC', outcome: workspaceFailure(error) })
      throw error
    }
  }

  private get sessionOwnership(): SessionOwnership | undefined {
    const state = this.ctx.get(sessionOwnershipKey) as SessionOwnership | undefined
    return typeof state?.sessionIds === 'function' ? state : undefined
  }

  private ownSessions(accountId: string, ids: readonly SessionId[]): SessionId[] {
    const sessions = this.sessionOwnership
    return sessions === undefined ? [] : ids.filter(id => sessions.ownsSession(accountId, id))
  }

  private sessionsIn(accountId: string, workspace: WorkspaceView): SessionId[] {
    return this.sessionOwnership?.sessionIdsAtPath(accountId, workspace.path).map(SessionId) ?? []
  }

  private workspaceView(accountId: string, workspace: WorkspaceView): WorkspaceView {
    return { ...workspace, sessionIds: orderedWorkspaceSessions(workspace, this.sessionsIn(accountId, workspace)) }
  }

  private async command<T>(run: (scope: ReturnType<AccountWorkspaceController['current']>) => Promise<T>): Promise<T> {
    const scope = this.current()
    try {
      const result = await run(scope)
      scope.permit()
      return result
    } catch (error) {
      return projectError(error)
    }
  }

  private current(signal?: AbortSignal) {
    const invocation = this.ctx.invocation
    if (invocation === undefined) deny('unknown', 'account-required')
    const { peer, request: { method } } = invocation
    const accountId = identity(this.ctx, peer)
    if (accountId === undefined) deny(method, 'account-required')
    const cancellation = AbortSignal.any([peer.signal, signal ?? invocation.signal, this.lifetime.signal])
    const permit = () => {
      if (identity(this.ctx, peer) !== accountId) deny(method, 'account-required')
      if (cancellation.aborted) throw new RemoteError('gateway/cancelled', 'Workspace request cancelled', {})
    }
    permit()
    return { accountId, cancellation, method, permit }
  }
}

/** Call from the composed account workspace plugin after selecting the central storage backend. */
export async function mountCentralWorkspaceController(ctx: Context, registry: CentralWorkspaces): Promise<void> {
  if (ctx.get('workspaceController') !== undefined) {
    throw new EnvironmentError('WORKSPACE_CONTROLLER_ALREADY_MOUNTED', 'Disable the stock WorkspaceController row before mounting the account workspace plugin')
  }
  const scope = ctx.isolate('directoryPicker')
  // Keep the official service, Remote decorators, generated codecs and stock
  // namespace. Its DirectoryPickerController has no central-host filesystem.
  const fiber = scope.plugin({
    inject: [...WorkspaceController.inject, 'userAuth'],
    apply(active) { new AccountWorkspaceController(active, registry) },
  })
  try {
    await fiber.await()
    registry.publishOwnership(fiber.ctx, true)
    fiber.ctx.effect(() => fiber.ctx.provide(workspaceSessionOrderKey, Object.freeze({
      forget: (accountId: string, id: SessionId) => registry.forgetSession(accountId, id),
    })))
  } catch (error) {
    await fiber.dispose()
    throw error
  }
}


export const name = 'enterprise-workspace-controller'

export async function apply(ctx: Context): Promise<void> {
  const backendKey = 'persistence.workspace'
  await ctx.inject([backendKey, 'userAuth', 'remoteAccess', 'typert', 'workspaceRegistry'], async active => {
    const backend = active.get(backendKey) as WorkspacePersistenceV1
    if (backend?.version !== 1 || backend.kv === undefined) {
      throw new EnvironmentError('WORKSPACE_STORAGE_UNAVAILABLE', 'The central backend does not support workspace storage')
    }
    // Keep the durable directory readable even when the execution bundle is offline.
    const current = () => {
      const provider = executionFor(active)
      if (!provider) throw new EnvironmentError('EXECUTION_PROVIDER_UNAVAILABLE', 'Account execution is unavailable')
      return provider
    }
    const execution: CentralWorkspaceOptions = {
      identity: id => current().identity(id),
      execution: (id, options) => current().execution(id, options),
      hasSessionHistory: id => current().hasSessionHistory(id),
    }
    const registry = await CentralWorkspaces.open(backend.kv, execution)
    try {
      await mountCentralWorkspaceController(active, registry)
      active.effect(() => () => registry.close(), 'central workspace storage')
      active.inject([workspaceExecutionKey], async ready => {
        const provider = executionFor(ready)
        if (!provider) return
        await mountAccountDirectoryPicker(ready, provider)
        ready.effect(() => ready.provide(directoryPickerAvailability, Object.freeze({ available: true })))
      })
    } catch (error) {
      await registry.close()
      throw error
    }
  })
}
