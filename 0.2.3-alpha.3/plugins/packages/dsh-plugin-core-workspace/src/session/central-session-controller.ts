import { canAutomate } from '../schedule/authority.js'
/** Preserve the native Session contract while creating only account-owned Agents. */
import { randomUUID } from 'node:crypto'
import { addAbortListener } from 'node:events'
import type { IncomingMessage } from 'node:http'
import { posix } from 'node:path'
import { Service, type Context } from '@deepseek-ai/cordis'
import { installModelSelection, type Agent, type AgentHandle, type AgentSetup } from '@deepseek-ai/dsh-agent'
import {
  SessionController, type SessionCreateRequest, type SessionCreateValue, type SessionFollowFrame, type SessionFollowRequest,
  type SessionAttachmentRequest, type SessionAttachmentValue,
  type SessionCancelRequest, type SessionCancelValue, type SessionPromptRequest, type SessionPromptValue,
  type SessionAddress, type SessionControlFrame, type SessionEventFrame, type SessionEventsPage, type SessionObserveEventRequest,
  type SessionPageRequest, type SessionProjectionFrame, type SessionProjectionsRequest, type SessionProjectionsValue,
  type SessionUpdateQueueRequest, type SessionUpdateQueueValue,
  type ModelCatalog, type SessionRenameRequest, type SessionRenameValue, type SessionSelectModelRequest, type SessionSelectModelValue,
} from '@deepseek-ai/dsh-api-session-controller'
import { TYPERT } from '@deepseek-ai/dsh-api-session-controller/typert'
import type {} from '@deepseek-ai/dsh-api-remote-access'
import { SessionId, type Session, type SessionSeq } from '@deepseek-ai/dsh-session'
import { RemoteError, type PeerScope } from '@deepseek-ai/dsh-typert-protocol'
import type { TypertContribution } from '@deepseek-ai/dsh-typert-registry'
import z from '@deepseek-ai/schemastery'
import { AccountExecutions, accountExecutionDrainKey, type AccountExecutionDrain } from '../account/account-executions.js'
import { openAgentScope } from '../execution/central-execution.js'
import type { ExecutionScope, PrivateDirectoryRequest } from '../execution/workspace-execution.js'
import { centralSessionDirectoryKey, type CentralSessionDirectory } from './central-session-state.js'
import { workspaceExecutionKey, executionFor } from '../execution/workspace-execution.js'
import { workspaceOwnershipChanged, workspaceOwnershipKey, type WorkspaceOwnership } from '../workspace/central-workspaces.js'
import { blankLength, possibleBlank } from './blank-session.js'
import { registerAccountRecovery } from './session-recovery.js'
import { registerSessionDeletion } from './session-deletion.js'
import { optionalSessionAttachments } from '../attachments/optional-session-attachments.js'
import { ordinaryChatKey, ordinaryService, type OrdinaryChat } from './ordinary-session.js'
import { confirmedInput, noEarlierPrompt, observeSession, type SessionObservation } from './session-audit.js'
import { PromptCheckpoints, unconfirmedPrompt, wakeAcceptedPrompt } from './prompt-checkpoint.js'
import { captureShutdownQueue, recoverShutdownQueue } from './shutdown-queue.js'
import { EnvironmentError } from '../types.js'

interface AccountAuthority {
  identityOf(peer: PeerScope): { readonly user: { readonly id: string } } | undefined
  resolveManagementRequest(request: IncomingMessage): { readonly user: { readonly id: string } } | undefined
  authorizeUser?(accountId: string, capability: 'system.self.access'): unknown
}

interface AttachmentScope {
  withPeer<T>(peer: PeerScope, sessionId: SessionId, signal: AbortSignal, operation: () => Promise<T>): Promise<T>
}

interface Presets {
  resolve(id?: string): Promise<{ readonly id: string }>
  mount(ctx: Context, id: string): Promise<void>
  presetForSession?(session: Session): string | undefined
}

type AgentOptions = NonNullable<Parameters<Context['agents']['create']>[0]['agentOptions']>
interface ModelDefaults { currentSelection(): Pick<AgentOptions, 'provider' | 'model' | 'reasoningEffort'> }
interface SessionTitles {
  rename(session: Session, title: string): { readonly title: string; readonly eventSeq: SessionSeq }
}
type SessionAction = 'session/create' | 'session/follow' | 'session/attachment' | 'session/rename' | 'session/prompt' | 'session/cancel' | 'session/selectModel' | 'session/modelCatalog'
type RestoreAction = Extract<SessionAction, 'session/create' | 'session/follow' | 'session/rename' | 'session/prompt' | 'session/selectModel'>
type RestoreTarget = { readonly sessionId: SessionId; readonly workspaceId?: string; readonly cwd: string }
type SetupExecution = (ctx: Context, agent: Agent) => void
type CheckAuthority = () => boolean
type AgentScope = { readonly scope: ExecutionScope; readonly stopObserving: () => void }

export const scheduledSessionsKey = 'enterpriseScheduledSessions'
export interface ScheduledSessions {
  readonly shutdownSignal: AbortSignal
  createReserved(request: SessionCreateRequest & { readonly cwd: string; readonly sessionId: SessionId }): Promise<SessionCreateValue>
  activate(sessionId: SessionId): Promise<Agent>
}

const officialPackage = '@deepseek-ai/dsh-api-session-controller'
const attachmentScopeKey = 'platform.attachmentScope'

function accountOf(ctx: Context, peer: PeerScope): string | undefined {
  if (String(peer.principal.kind) !== 'dshAccount' || peer.signal.aborted) return
  return (ctx.get('userAuth') as AccountAuthority | undefined)?.identityOf(peer)?.user.id
}

function deny(reason: string, action: SessionAction = 'session/create'): never {
  throw new RemoteError('remote-access/denied', 'The session cannot be opened in this workspace', {
    action, reason,
  })
}

class AccountSessionController extends SessionController {
  private readonly lifetime = new AbortController()
  private readonly executions: AccountExecutions
  private readonly managed = new WeakMap<Agent, string>()
  private readonly managedHandles = new WeakMap<Agent, AgentHandle>()
  private readonly agentScopes = new WeakMap<Agent, AgentScope>()
  private readonly ordinaryBindings = new WeakMap<Agent, OrdinaryChat>()
  private ordinary?: OrdinaryChat
  private readonly restores = new Map<SessionId, { callers: Set<CheckAuthority>; operation: Promise<void> }>()
  private readonly inputOperations = new WeakMap<Agent, Promise<unknown>>()
  private readonly promptCheckpoints: PromptCheckpoints
  private shutdownRecovery?: Promise<void>

  constructor(private readonly owner: Context, private readonly directory: CentralSessionDirectory, nativeScope: Context,
    private readonly stopping: AbortController) {
    super(nativeScope, { nativeOpen: false })
    this.executions = new AccountExecutions(roots => this.drainDescendants(roots))
    this.installNativeAgentLookups(nativeScope)
    this.promptCheckpoints = new PromptCheckpoints(owner)
    owner.effect(() => async () => {
      this.lifetime.abort()
      await Promise.allSettled([...this.restores.values()].map(pending => pending.operation))
    }, 'account session execution lifetime')
  }

  private installNativeAgentLookups(nativeScope: Context): void {
    const source = this.owner
    const nativeAgents = {
      get: (id) => {
        const agent = source.agents.get(id)
        return agent !== undefined && this.managed.has(agent) && !this.agentScopes.get(agent)?.scope.connectionSignal?.aborted
          ? agent : undefined
      },
      create: (...args) => source.agents.create(...args),
      turnBoundaryOf: (...args) => source.agents.turnBoundaryOf(...args),
      // Native commands, terminal and upload lookups may race a cold conversation's
      // authorized follow. Only the account controller can acquire its write handle.
      resume: async ({ resumeSessionId }) => {
        await this.restores.get(resumeSessionId)?.operation
        const agent = source.agents.get(resumeSessionId)
        const handle = agent === undefined ? undefined : this.managedHandles.get(agent)
        if (handle === undefined || this.agentScopes.get(handle.agent)?.scope.connectionSignal?.aborted) {
          throw new RemoteError('session/writer-held', 'The account session execution environment is not open.', { sessionId: resumeSessionId })
        }
        return handle
      },
    } satisfies Pick<Context['agents'], 'get' | 'create' | 'resume' | 'turnBoundaryOf'>
    nativeScope.provide('agents', nativeAgents as Context['agents'])
  }

  async initialize(sessionDeletion: boolean): Promise<void> {
    const ownership = this.directory.projection()
    this.owner.on('agent/created', ({ agent }) => {
      // Native controller lookups can restore a root outside the account setup path.
      if (this.directory.isDeletedOrDeleting(agent.id)) deny('session-not-owned', 'session/follow')
      const accountId = ownership.accountOfSession(agent.id)
      if (accountId !== undefined && this.managed.get(agent) !== accountId) {
        deny('session-agent-scope-unverified', 'session/follow')
      }
    }, { prepend: true })
    await super[Service.init]()
    this.owner.fiber.assertActive()
    // This is an optional capability. Withdrawal stops only its Agents; their native logs remain readable.
    this.owner.inject([ordinaryChatKey], active => {
      const service = ordinaryService(active)
      if (!service) return
      this.ordinary = service
      active.effect(() => () => this.stopOrdinary(service), 'ordinary account sessions')
      this.checkShutdownQueues()
    })
    await this.directory.activate(this.owner)
    const schedule: ScheduledSessions = {
      shutdownSignal: this.stopping.signal,
      createReserved: (request) => this.createScheduled(request),
      activate: (sessionId) => this.activateScheduled(sessionId),
    }
    this.owner.effect(() => this.owner.provide(scheduledSessionsKey, Object.freeze(schedule)))
    const executionDrain: AccountExecutionDrain = {
      activeAccounts: () => this.executions.activeAccounts(),
      drain: accountId => this.executions.drain(accountId),
    }
    this.owner.effect(() => this.owner.provide(accountExecutionDrainKey, Object.freeze(executionDrain)))
    this.owner.inject(['connection', 'webServer', workspaceExecutionKey], active => registerAccountRecovery(active, {
      accountOf: peer => accountOf(active, peer),
      accountForRequest: request => (active.get('userAuth') as AccountAuthority)?.resolveManagementRequest(request)?.user.id,
      owns: (accountId, sessionId) => this.directory.record(accountId, sessionId) !== undefined,
      restore: (accountId, sessionId, authorized) => this.restore(
        accountId, this.requireTarget(accountId, sessionId, 'session/follow'), authorized, 'session/follow',
      ),
    }))
    const controller = this
    this.owner.inject(['connection', 'webServer'], active => registerSessionDeletion(active, this.directory, {
      accountOf: peer => accountOf(active, peer),
      accountForRequest: request => (active.get('userAuth') as AccountAuthority)?.resolveManagementRequest(request)?.user.id,
      async quiesce(accountId, sessionId) {
        await controller.quiesceDeletion(accountId, sessionId)
      },
    }, sessionDeletion))
    this.owner.effect(() => {
      const stop = () => {
        try { this.capturePendingOnShutdown() }
        catch { this.owner.logger.warn('Could not capture account Session queues on shutdown') }
      }
      // The official CLI starts disposal in its signal listener. Register before it runs.
      const signals = (['SIGINT', 'SIGTERM'] as const).filter(signal => process.listenerCount(signal) > 0)
      for (const signal of signals) process.prependListener(signal, stop)
      return () => {
        for (const signal of signals) process.off(signal, stop)
      }
    }, 'account Session graceful shutdown signals')
    this.owner.on('platform/account-lifecycle-changed', () => this.checkShutdownQueues())
    this.owner.on(workspaceOwnershipChanged, () => this.checkShutdownQueues())
    this.owner.inject([workspaceExecutionKey], active => {
      if (!executionFor(active)) return
      this.checkShutdownQueues()
      active.effect(() => async () => {
        await Promise.all(this.executions.activeAccounts().map(id => this.executions.drain(id)))
      })
    })
    this.checkShutdownQueues()
  }

  private async stopOrdinary(service: OrdinaryChat): Promise<void> {
    if (this.ordinary === service) this.ordinary = undefined
    const agents = this.executions.snapshotActiveAgents().filter(agent => this.ordinaryBindings.get(agent) === service)
    await this.drainDescendants(agents)
    await Promise.all(agents.map(agent => this.managedHandles.get(agent)?.dispose()))
  }

  private available(accountId: string, target: RestoreTarget): boolean {
    if (target.workspaceId !== undefined) {
      return this.workspaceOwnership.workspace(accountId, target.workspaceId)?.path === target.cwd
    }
    return this.ordinary?.accepts(accountId, target.sessionId, target.cwd) === true
  }

  private bindOrdinary(agentCtx: Context, agent: Agent, accountId: string, service: OrdinaryChat): void {
    if (service !== this.ordinary) deny('ordinary-session-unavailable', 'session/follow')
    service.bind(agentCtx, agent, accountId)
    this.ordinaryBindings.set(agent, service)
  }

  private checkShutdownQueues(): void {
    if (!executionFor(this.owner) || this.shutdownRecovery !== undefined || this.stopping.signal.aborted || this.lifetime.signal.aborted) return
    this.shutdownRecovery = this.restoreQueuesAtStartup().finally(() => { this.shutdownRecovery = undefined })
  }

  private capturePendingOnShutdown(): void {
    if (this.stopping.signal.aborted) return
    this.stopping.abort()
    const archived = this.owner.workspaceRegistry.archivedSessionIds
    for (const agent of this.executions.snapshotActiveAgents()) {
      try {
        const accountId = this.managed.get(agent)
        if (accountId === undefined || archived.includes(agent.id)) continue
        const owner = this.directory.record(accountId, agent.id)
        if (owner === undefined) continue
        const queue = captureShutdownQueue(agent, owner)
        if (queue === undefined) continue
        void this.directory.recordShutdownQueue(queue).catch(() => {
          this.owner.logger.warn('Could not persist a pending account Session queue during shutdown')
        })
        // Perform this exact inbox transfer synchronously. A user cancellation cannot
        // interleave between the recorded queue cut and the shutdown's own full clear.
        agent.cancel({ kind: 'disposed' }, { keepInbox: false })
      } catch { this.owner.logger.warn('Could not prepare a pending account Session queue during shutdown') }
    }
  }

  private async restoreQueuesAtStartup(): Promise<void> {
    for (const queue of this.directory.shutdownQueueEntries()) {
      try {
        const sessionId = SessionId(queue.sessionId)
        if (this.owner.workspaceRegistry.archivedSessionIds.includes(sessionId)) {
          await this.directory.forgetShutdownQueue(sessionId)
          continue
        }
        const permitted = () => this.canRunRecoveredQueue(queue.accountId, { ...queue, sessionId })
        if (!permitted()) continue
        await this.restore(queue.accountId, this.requireTarget(queue.accountId, sessionId, 'session/follow'), permitted, 'session/follow')
      } catch { this.owner.logger.warn('A pending account Session queue remains available for an authorized reopen') }
    }
  }

  private canRunRecoveredQueue(accountId: string, target: RestoreTarget): boolean {
    const row = this.directory.record(accountId, target.sessionId)
    return !this.stopping.signal.aborted && !this.lifetime.signal.aborted
      && (this.owner.get('userAuth') as AccountAuthority | undefined)?.authorizeUser?.(accountId, 'system.self.access') !== undefined
      && row?.cwd === target.cwd && row.workspaceId === target.workspaceId && this.available(accountId, target)
      && !this.owner.workspaceRegistry.archivedSessionIds.includes(target.sessionId)
  }

  override async create(request: SessionCreateRequest): Promise<SessionCreateValue> {
    const invocation = this.ctx.invocation
    const accountId = invocation === undefined ? undefined : accountOf(this.ctx, invocation.peer)
    return observeSession(this.owner, 'session.create', accountId, request.sessionId, audit => {
      if (invocation === undefined || accountId === undefined) deny('account-required')
      const { peer } = invocation
      const signal = AbortSignal.any([peer.signal, invocation.signal, this.lifetime.signal])
      // Path and ID requests for the same workspace share one creation queue.
      // Never share the first peer's promise or authorization with a waiter.
      const workspaceId = request.cwd === undefined ? request.workspaceId
        : this.workspaceOwnership.workspaceAt(accountId, request.cwd)?.workspaceId
      const scope = JSON.stringify(['session/create', accountId, workspaceId])
      return this.executions.run(accountId, () => this.directory.withLifecycle(scope, () => {
        signal.throwIfAborted()
        const authorized = () => accountOf(this.ctx, peer) === accountId
        if (!authorized()) deny('account-required')
        return this.createInAccount(accountId, request, signal, authorized, audit)
      }))
    })
  }

  private async createInAccount(accountId: string, request: SessionCreateRequest, signal: AbortSignal,
    authorized: CheckAuthority, audit: SessionObservation, reservedId?: SessionId): Promise<SessionCreateValue> {
    this.stopping.signal.throwIfAborted()
    if (!executionFor(this.owner)) deny('account-execution-unavailable', 'session/create')
    if ((request.workspaceId !== undefined && (request.cwd !== undefined || typeof request.workspaceId !== 'string' || !request.workspaceId))
      || (request.cwd !== undefined && (typeof request.cwd !== 'string' || !request.cwd))) {
      throw new RemoteError('gateway/bad-request', 'Choose a workspace or its directory', {})
    }
    if (request.agentPreset === 'cordis') {
      throw new RemoteError('gateway/bad-request', 'The requested Agent preset is unavailable', {})
    }
    const ownership = this.workspaceOwnership
    const implicit = request.workspaceId === undefined && request.cwd === undefined
    const ordinary = implicit ? this.ordinary : undefined
    const workspace = implicit ? undefined : request.cwd === undefined
      ? ownership.workspace(accountId, request.workspaceId) : ownership.workspaceAt(accountId, request.cwd)
    if (!workspace && !ordinary) deny(implicit ? 'ordinary-session-unavailable' : 'workspace-required')
    const workspaceId = workspace?.workspaceId
    audit.workspaceId = workspaceId
    audit.mode = implicit ? 'ordinary' : 'workspace'
    const permitTarget = (sessionId: SessionId, cwd: string) => !signal.aborted && authorized()
      && (!ordinary || this.ordinary === ordinary) && this.available(accountId, { sessionId, workspaceId, cwd })
    const persistence = this.owner.sessionPersistence
    const requested = request.sessionId
    if (requested !== undefined && reservedId === undefined) {
      const row = this.directory.record(accountId, requested)
      if (!row || row.workspaceId !== workspaceId || (workspace && row.cwd !== workspace.path)
        || (ordinary && (row.kind !== 'ordinary' || !ordinary.accepts(accountId, requested, row.cwd)))) {
        deny('session-not-owned-by-workspace')
      }
    }
    const sessionId = reservedId ?? SessionId('session-' + randomUUID())
    let reserved = false
    let created: Awaited<ReturnType<Context['agents']['create']>> | undefined
    let committed = false
    try {
      const presets = this.presets
      if (presets === undefined && request.agentPreset !== undefined) {
        throw new RemoteError('gateway/bad-request', 'The requested Agent preset is unavailable', {})
      }
      const preset = (await presets?.resolve(request.agentPreset))?.id
      if (preset === 'cordis') {
        throw new RemoteError('gateway/bad-request', 'The requested Agent preset is unavailable', {})
      }
      if (!authorized()) deny('session-create-expired')
      if (reservedId === undefined) {
        for (const id of this.directory.blankCandidates(accountId, workspaceId, requested)) {
          const row = this.directory.record(accountId, id)
          if (!row || row.workspaceId !== workspaceId || (workspace && workspace.path !== row.cwd)
            || (ordinary && (row.kind !== 'ordinary' || !ordinary.accepts(accountId, id, row.cwd)))) continue
          const target = { sessionId: id, workspaceId, cwd: row.cwd }
          const permit = () => permitTarget(id, row.cwd)
          const reused = await this.directory.withLifecycle(id,
            () => this.reuseBlank(accountId, target, preset, signal, permit))
          if (reused) {
            if (!permit()) deny('session-create-expired')
            audit.committedId = id
            audit.reused = true
            return { sessionId: id, ...(preset === undefined ? {} : { agentPreset: preset }) }
          }
        }
      }
      signal.throwIfAborted()
      if (!authorized()) deny('session-create-expired')
      let cwd: string
      let preparation: PrivateDirectoryRequest | undefined
      if (ordinary) {
        const { home, prepareDefault } = await ownership.planAccountHome(accountId, signal)
        if (!authorized() || this.ordinary !== ordinary || home !== ownership.accountHome(accountId)) {
          deny('session-create-expired')
        }
        cwd = await ordinary.prepare(accountId, sessionId, signal)
        preparation = { privateDirectory: cwd, prepareDefault }
      } else {
        cwd = workspace!.path
      }
      const requireCurrent = () => {
        signal.throwIfAborted()
        this.stopping.signal.throwIfAborted()
        if (!permitTarget(sessionId, cwd)) deny('session-create-expired')
      }
      requireCurrent()
      created = await this.withExecution(accountId, cwd, signal, 'session/create', async bind => {
        requireCurrent()
        if (reservedId !== undefined && (await persistence.stat(reservedId, { signal })) !== undefined) {
          deny('scheduled-session-already-stored')
        }
        await this.directory.reserve(sessionId, accountId, workspaceId, cwd)
        reserved = true
        const setup: AgentSetup = async (agentCtx, agent) => {
          bind(agentCtx, agent)
          if (preset !== undefined) await presets?.mount(agentCtx, preset)
          if (ordinary) this.bindOrdinary(agentCtx, agent, accountId, ordinary)
          return { commit: requireCurrent }
        }
        return this.owner.agents.create({
          sessionId, signal, setup,
          meta: { cwd, ...(preset === undefined ? {} : { agentPreset: preset }) },
          agentOptions: this.agentOptions(),
        })
      }, preparation)
      if (ordinary) requireCurrent()
      this.ownExecution(accountId, created)
      await this.owner.sessions.flush(created.agent.session)
      const stored = await persistence.stat(sessionId)
      await this.directory.confirm(sessionId, stored?.header)
      committed = true
      audit.committedId = sessionId
      // Stock SessionCreated happened before the ownership row was visible to remote consumers.
      if (this.directory.record(accountId, sessionId)?.cwd === cwd) {
        try {
          this.owner.emit('api-session/added', {
            sessionId, cwd, updatedAt: created.agent.session.header.createdAt,
            agentAvailable: true, formatStatus: 'current', blank: true, running: created.agent.status === 'running',
          })
        } catch { this.owner.logger.warn('Could not publish the committed account Session summary') }
      }
      if (!authorized()) deny('account-required')
      return { sessionId, ...(preset === undefined ? {} : { agentPreset: preset }) }
    } catch (error) {
      if (!committed) {
        if (created !== undefined) await created.dispose().catch(() => {})
        if (reserved) await this.directory.discardUnwritten(sessionId, persistence).catch(() => {})
      }
      if (error instanceof RemoteError) throw error
      throw new RemoteError('gateway/internal', 'Could not prepare the account session', {}, { cause: error })
    }
  }

  private async reuseBlank(accountId: string, target: RestoreTarget, preset: string | undefined,
    signal: AbortSignal, permit: CheckAuthority): Promise<boolean> {
    const { sessionId: id, cwd, workspaceId } = target
    const eligible = () => {
      if (!permit()) deny('session-create-expired')
      const row = this.directory.record(accountId, id)
      const agent = this.owner.agents.get(id)
      return row?.cwd === cwd && row.workspaceId === workspaceId && this.directory.possibleBlank(id)
        && !this.owner.workspaceRegistry.archivedSessionIds.includes(id)
        && !this.owner.workspaceRegistry.pinnedSessionIds.includes(id)
        && (!agent || (this.managed.get(agent) === accountId && agent.status === 'idle'
          && !this.inputOperations.has(agent) && !agent.inbox.nextTurn.length && !agent.inbox.nextStep.length))
    }
    if (!eligible()) return false
    const stored = await this.owner.sessionPersistence.stat(id, { signal })
    if (!stored || !possibleBlank(stored.header, stored.eventCount) || stored.header.id !== id
      || stored.header.cwd !== cwd || stored.header.agentPreset !== preset) return false
    const activity = await this.owner.waterfall('workspace/session-activity', { sessionId: id }, () => Promise.resolve([]))
    if (activity.length || !eligible() || !await this.promptCheckpoints.readable(id, signal)) return false
    if (await blankLength(this.owner, id, cwd, preset, signal) === undefined || !eligible()) return false
    try {
      await this.restore(accountId, this.requireTarget(accountId, id, 'session/create'), permit, 'session/create')
    } catch (error) {
      if (error instanceof RemoteError) throw error
      throw new RemoteError('gateway/internal', 'Could not prepare the account session', {}, { cause: error })
    }
    // A cold resume can append an end-seed marker. Recheck the live writer
    // so an intervening prompt, rename or execution cannot pass as a blank.
    const length = await blankLength(this.owner, id, cwd, preset, signal)
    return length !== undefined && eligible() && this.managedAgent(accountId, target, 'session/create').session.seq === length
  }

  private automationAllowed(accountId: string): boolean {
    return !this.lifetime.signal.aborted && !this.stopping.signal.aborted
      && canAutomate(this.owner, accountId)
  }

  private createScheduled(request: SessionCreateRequest & { readonly cwd: string; readonly sessionId: SessionId }): Promise<SessionCreateValue> {
    const accountId = this.workspaceOwnership.accountAtWorkspace(request.cwd)
    return observeSession(this.owner, 'session.create', accountId, request.sessionId, audit => {
      if (accountId === undefined || !this.automationAllowed(accountId)) deny('workspace-required')
      return this.executions.run(accountId, () => this.createInAccount(accountId, request, this.lifetime.signal,
        () => this.automationAllowed(accountId), audit, request.sessionId))
    }, 'schedule')
  }

  private async activateScheduled(sessionId: SessionId): Promise<Agent> {
    const accountId = this.directory.projection().accountOfSession(sessionId)
    if (accountId === undefined) throw new RemoteError('session/not-found', 'The scheduled session does not exist', { sessionId })
    const authorized = () => this.automationAllowed(accountId)
    if (!authorized()) deny('account-required', 'session/follow')
    const target = this.requireTarget(accountId, sessionId, 'session/follow')
    await this.restore(accountId, target, authorized, 'session/follow')
    if (!authorized()) deny('account-required', 'session/follow')
    return this.managedAgent(accountId, target, 'session/follow')
  }

  override async *follow(request: SessionFollowRequest, signal: AbortSignal): AsyncIterable<SessionFollowFrame> {
    const peer = this.ctx.invocation?.peer
    const accountId = peer === undefined ? undefined : accountOf(this.ctx, peer)
    if (accountId === undefined || peer === undefined) deny('account-required', 'session/follow')
    const verify = this.historyGuard(request.address)
    if (!verify) deny('account-required', 'session/follow')
    // Web requests activation for child views too. Only a directly owned root may resume a writer.
    if (request.activate === true && request.address.kind === 'session' && executionFor(this.owner)) {
      const { sessionId } = request.address
      const row = this.requireOwnedSession(accountId, sessionId)
      if (row.kind !== 'ordinary' || this.ordinary) {
        void this.restore(accountId, this.requireTarget(accountId, sessionId, 'session/follow'),
          () => accountOf(this.owner, peer) === accountId, 'session/follow')
      }
    }
    const lifetime = AbortSignal.any([signal, peer.signal, this.lifetime.signal])
    // Keep the original address for native parent and mode checks.
    for await (const frame of super.follow({ ...request, activate: false }, lifetime)) {
      await this.requireCommittedAddress(request.address, lifetime)
      verify()
      yield frame
    }
  }

  override async *control(signal: AbortSignal): AsyncIterable<SessionControlFrame> {
    for await (const frame of super.control(signal)) {
      if (frame.type === 'baseline') {
        const ready = await Promise.all(Object.entries(frame.value.projections).map(async ([id, projection]) => {
          const readable = await this.promptCheckpoints.readable(SessionId(id), signal)
          return readable && this.ctx.remoteAccess.allows({ kind: 'session', id: SessionId(id) }) ? [id, projection] : undefined
        }))
        yield { type: 'baseline', value: { projections: Object.fromEntries(ready.filter(entry => entry !== undefined)) } }
        continue
      }
      if (await this.promptCheckpoints.readable(frame.sessionId, signal)
        && this.ctx.remoteAccess.allows({ kind: 'session', id: frame.sessionId })) yield frame
    }
  }

  override async events(request: SessionPageRequest, signal: AbortSignal): Promise<SessionEventsPage> {
    const verify = this.historyGuard(request.address)
    const value = await super.events(request, signal)
    await this.requireCommittedAddress(request.address, signal)
    verify?.()
    return value
  }

  override page(request: SessionPageRequest, signal: AbortSignal): Promise<SessionEventsPage> {
    return this.events(request, signal)
  }

  override async *observeEvent(request: SessionObserveEventRequest, signal: AbortSignal): AsyncIterable<SessionEventFrame> {
    for await (const frame of super.observeEvent(request, signal)) {
      await this.requireCommittedAddress(request.address, signal)
      yield frame
    }
  }

  override async projections(request: SessionProjectionsRequest, signal: AbortSignal): Promise<SessionProjectionsValue> {
    const verify = this.historyGuard(request.sessionId)
    const value = await super.projections(request, signal)
    await this.requireCommittedRead(request.sessionId, signal)
    verify?.()
    return value
  }

  override async *observeProjections(request: SessionProjectionsRequest, signal: AbortSignal): AsyncIterable<SessionProjectionFrame> {
    for await (const frame of super.observeProjections(request, signal)) {
      await this.requireCommittedRead(request.sessionId, signal)
      yield frame
    }
  }

  private historyGuard(target: SessionAddress | SessionId): (() => void) | undefined {
    const peer = this.ctx.invocation?.peer
    if (!peer || String(peer.principal.kind) !== 'dshAccount') return
    const accountId = accountOf(this.owner, peer)
    if (!accountId) deny('account-required', 'session/follow')
    const verify = () => {
      if (accountOf(this.owner, peer) !== accountId) deny('account-required', 'session/follow')
      if (typeof target === 'string') {
        if (this.directory.subagentParent(accountId, target) === undefined) this.requireOwnedSession(accountId, target)
      } else if (target.kind === 'session') {
        this.requireOwnedSession(accountId, target.sessionId)
      } else if (!target.parentSessionId || this.directory.subagentParent(accountId, target.childSessionId) !== target.parentSessionId) {
        deny('session-not-owned', 'session/follow')
      }
    }
    verify()
    return verify
  }

  private requireCommittedAddress(address: SessionAddress, signal: AbortSignal): Promise<void> {
    return this.requireCommittedRead(address.kind === 'session' ? address.sessionId : address.childSessionId, signal)
  }

  private async requireCommittedRead(sessionId: SessionId, signal: AbortSignal): Promise<void> {
    if (this.directory.isDeletedOrDeleting(sessionId)) deny('session-not-owned', 'session/follow')
    if (!await this.promptCheckpoints.readable(sessionId, signal)) throw unconfirmedPrompt()
  }

  override async attachment(request: SessionAttachmentRequest): Promise<SessionAttachmentValue> {
    const invocation = this.ctx.invocation
    const accountId = invocation === undefined ? undefined : accountOf(this.ctx, invocation.peer)
    if (invocation === undefined || accountId === undefined) deny('account-required', 'session/attachment')
    this.requireOwnedSession(accountId, request.sessionId, 'session/attachment')
    const scope = this.owner.get(attachmentScopeKey) as AttachmentScope | undefined
    if (typeof scope?.withPeer !== 'function' || this.owner.get('attachments') === undefined) deny('account-attachment-scope-unavailable', 'session/attachment')
    const { peer } = invocation
    const signal = AbortSignal.any([peer.signal, invocation.signal, this.lifetime.signal])
    return scope.withPeer(peer, request.sessionId, signal, () => super.attachment(request))
  }

  override async prompt(request: SessionPromptRequest, signal: AbortSignal): Promise<SessionPromptValue> {
    const action = 'session/prompt'
    const invocation = this.ctx.invocation
    const accountId = invocation === undefined ? undefined : accountOf(this.ctx, invocation.peer)
    return observeSession(this.owner, 'session.prompt', accountId, request.sessionId, async audit => {
      if (invocation === undefined || accountId === undefined) deny('account-required', action)
      const scope = this.owner.get(attachmentScopeKey) as AttachmentScope | undefined
      const usesAttachments = request.content.some(part => part.type !== 'text')
      if (usesAttachments && (typeof scope?.withPeer !== 'function' || this.owner.get('attachments') === undefined
        || this.owner.get('fileUploads') === undefined)) deny('account-attachment-scope-unavailable', action)
      const { peer } = invocation
      const target = this.requireTarget(accountId, request.sessionId, action)
      audit.workspaceId = target.workspaceId
      audit.mode = target.workspaceId === undefined ? 'ordinary' : 'workspace'
      const lifetime = AbortSignal.any([signal, invocation.signal, peer.signal, this.lifetime.signal, this.stopping.signal])
      lifetime.throwIfAborted()
      await this.restore(accountId, target, () => accountOf(this.owner, peer) === accountId, action)
      const agent = this.requireManagedAgent(accountId, target, peer, action)
      return this.withInputOperation(agent, async () => {
        lifetime.throwIfAborted()
        if (target.workspaceId === undefined) {
          const service = this.ordinaryBindings.get(agent)
          if (!service || service !== this.ordinary) deny('ordinary-session-unavailable', action)
          await service.beforeInput(agent, accountId, lifetime)
          lifetime.throwIfAborted()
        }
        // The official prompt resolves the live Agent synchronously before its first await.
        if (this.requireManagedAgent(accountId, target, peer, action) !== agent) deny('session-agent-replaced', action)
        const first = noEarlierPrompt(this.owner, agent)
        const admission: { kind?: 'user' | 'retry' } = {}
        const result = await this.promptCheckpoints.admit(agent.session, request.requestId, () => {
          const accept = () => super.prompt(request, lifetime)
          return usesAttachments && typeof scope?.withPeer === 'function' ? scope.withPeer(peer, request.sessionId, lifetime, accept) : accept()
        }, admission)
        confirmedInput(audit, admission.kind, first, request.content, request.requestId, request.mode, result.accepted)
        lifetime.throwIfAborted()
        if (accountOf(this.owner, peer) !== accountId) deny('account-required', action)
        return result
      })
    })
  }

  override updateQueue(request: SessionUpdateQueueRequest): Promise<SessionUpdateQueueValue> {
    this.stopping.signal.throwIfAborted()
    return super.updateQueue(request)
  }

  override async modelCatalog(): Promise<ModelCatalog> {
    const peer = this.ctx.invocation?.peer
    if (peer === undefined || accountOf(this.ctx, peer) === undefined) deny('account-required', 'session/modelCatalog')
    const catalog = await super.modelCatalog()
    if (accountOf(this.ctx, peer) === undefined) deny('account-required', 'session/modelCatalog')
    return { ...catalog, failures: catalog.failures.map(({ id, name }) => ({ id, name, message: 'Model list unavailable' })) }
  }

  override async selectModel(request: SessionSelectModelRequest): Promise<SessionSelectModelValue> {
    const action = 'session/selectModel'
    const invocation = this.ctx.invocation
    const accountId = invocation === undefined ? undefined : accountOf(this.ctx, invocation.peer)
    if (invocation === undefined || accountId === undefined) deny('account-required', action)
    const { peer, signal } = invocation
    const lifetime = AbortSignal.any([signal, peer.signal, this.lifetime.signal])
    const target = this.requireTarget(accountId, request.sessionId, action)
    lifetime.throwIfAborted()
    await this.restore(accountId, target, () => accountOf(this.owner, peer) === accountId, action)
    const agent = this.requireManagedAgent(accountId, target, peer, action)
    return this.withInputOperation(agent, async () => {
      const { provider, model, reasoningEffort } = request
      const selected = { provider, model, ...(reasoningEffort === undefined ? {} : {
        reasoningEffort: reasoningEffort as NonNullable<AgentOptions['reasoningEffort']>,
      }) }
      lifetime.throwIfAborted()
      try {
        const models = this.owner.llm.listProviders().some(entry => entry.id === provider)
          ? await this.owner.llm.listModels(provider) : []
        if (!models.some(entry => entry.id === model)) throw new Error('Unknown model')
        await this.owner.llm.resolveCallConfig(selected, lifetime)
      } catch {
        lifetime.throwIfAborted()
        throw new RemoteError('session/model-unavailable', 'Select an available model', { provider, model })
      }
      lifetime.throwIfAborted()
      if (this.requireManagedAgent(accountId, target, peer, action) !== agent) deny('session-agent-replaced', action)
      agent.model.select(selected)
      return { selected }
    })
  }

  private withInputOperation<T>(agent: Agent, operation: () => Promise<T>): Promise<T> {
    const previous = this.inputOperations.get(agent) ?? Promise.resolve()
    const next = previous.then(operation, operation)
    this.inputOperations.set(agent, next)
    return next.finally(() => {
      if (this.inputOperations.get(agent) === next) this.inputOperations.delete(agent)
    })
  }

  override cancel(request: SessionCancelRequest): SessionCancelValue {
    const action = 'session/cancel'
    const peer = this.ctx.invocation?.peer
    const accountId = peer === undefined ? undefined : accountOf(this.ctx, peer)
    if (peer === undefined || accountId === undefined) deny('account-required', action)
    const target = this.requireTarget(accountId, request.sessionId, action)
    this.requireManagedAgent(accountId, target, peer, action)
    return super.cancel(request)
  }

  override async rename(request: SessionRenameRequest): Promise<SessionRenameValue> {
    const action = 'session/rename'
    const invocation = this.ctx.invocation
    const accountId = invocation === undefined ? undefined : accountOf(this.ctx, invocation.peer)
    return observeSession(this.owner, 'session.rename', accountId, request.sessionId, async audit => {
      if (invocation === undefined || accountId === undefined) deny('account-required', action)
      const { peer } = invocation
      const { sessionId, title } = request
      const target = this.requireTarget(accountId, sessionId, action)
      audit.workspaceId = target.workspaceId
      audit.mode = target.workspaceId === undefined ? 'ordinary' : 'workspace'
      const titles = this.owner.get('sessionTitle') as SessionTitles | undefined
      if (titles === undefined) throw new RemoteError('gateway/internal', 'Session title service is unavailable', {})
      const signal = AbortSignal.any([peer.signal, invocation.signal, this.lifetime.signal])
      try {
        signal.throwIfAborted()
        await this.restore(accountId, target, () => accountOf(this.owner, peer) === accountId, action)
        signal.throwIfAborted()
        const agent = this.requireManagedAgent(accountId, target, peer, action)
        const accepted = titles.rename(agent.session, title)
        if (!await this.owner.sessions.flush(agent.session)) {
          throw new RemoteError('gateway/internal', 'Session storage could not confirm the title change', {})
        }
        return { title: accepted.title, seq: accepted.eventSeq }
      } catch (error) {
        if (error instanceof RemoteError) throw error
        if (error instanceof Error && error.name === 'SessionTitleInvalidError') {
          throw new RemoteError('session/title-invalid', error.message, { sessionId })
        }
        throw new RemoteError('gateway/internal', 'Could not save the session title', {}, { cause: error })
      }
    })
  }

  private requireManagedAgent(accountId: string, target: RestoreTarget, peer: PeerScope, action: SessionAction): Agent {
    if (accountOf(this.ctx, peer) !== accountId) deny('account-required', action)
    return this.managedAgent(accountId, target, action)
  }

  private managedAgent(accountId: string, target: RestoreTarget, action: SessionAction): Agent {
    const current = this.requireTarget(accountId, target.sessionId, action)
    const agent = this.owner.agents.get(target.sessionId)
    if (current.workspaceId !== target.workspaceId || current.cwd !== target.cwd
      || agent === undefined || this.managed.get(agent) !== accountId || agent.session.header.cwd !== target.cwd
      || (target.workspaceId === undefined && (!this.ordinary || this.ordinaryBindings.get(agent) !== this.ordinary))
      || this.agentScopes.get(agent)?.scope.connectionSignal?.aborted) {
      deny('session-agent-scope-unverified', action)
    }
    return agent
  }

  private requireTarget(accountId: string, sessionId: SessionId, action: SessionAction): RestoreTarget {
    const row = this.requireOwnedSession(accountId, sessionId, action)
    if (row.kind === 'ordinary') {
      if (!this.ordinary?.accepts(accountId, sessionId, row.cwd)) deny('ordinary-session-unavailable', action)
    } else {
      const workspace = this.workspaceOwnership.workspace(accountId, row.workspaceId)
      if (workspace !== undefined && workspace.path !== row.cwd) deny('session-not-owned-by-workspace', action)
    }
    return { sessionId, workspaceId: row.workspaceId, cwd: row.cwd }
  }

  private requireOwnedSession(accountId: string, sessionId: SessionId, action: SessionAction = 'session/follow') {
    return this.directory.record(accountId, sessionId) ?? deny('session-not-owned', action)
  }

  private restore(accountId: string, target: RestoreTarget, authorized: CheckAuthority, action: RestoreAction): Promise<void> {
    this.stopping.signal.throwIfAborted()
    if (!executionFor(this.owner)) deny('account-execution-unavailable', action)
    const pending = this.restores.get(target.sessionId)
    if (pending !== undefined) {
      pending.callers.add(authorized)
      return pending.operation
    }
    const live = this.owner.agents.get(target.sessionId)
    const binding = live !== undefined && this.managed.get(live) === accountId ? this.agentScopes.get(live) : undefined
    if (binding !== undefined && !binding.scope.connectionSignal?.aborted) return Promise.resolve()
    const callers = new Set([authorized])
    const operation = this.executions.run(accountId, () => binding !== undefined && live !== undefined
      ? this.reconnect(accountId, target, callers, action, live, binding)
      : this.resume(accountId, target, callers, action))
      .finally(() => this.restores.delete(target.sessionId))
    this.restores.set(target.sessionId, { callers, operation })
    if (action === 'session/follow') {
      void operation.catch(error => {
        if (this.lifetime.signal.aborted || ![...callers].some(check => check())) return
        this.owner.logger.warn('Could not restore the account Session execution scope')
        const message = error instanceof RemoteError ? error.message : 'Could not restore the session execution environment'
        this.owner.emit('api-session/error', target.sessionId, message)
      })
    }
    return operation
  }

  private async reconnect(accountId: string, target: RestoreTarget, callers: ReadonlySet<CheckAuthority>,
    action: RestoreAction, agent: Agent, binding: AgentScope): Promise<void> {
    const check = () => {
      this.requireRestoreAuthority(accountId, target, callers, action)
      if (this.owner.agents.get(target.sessionId) !== agent || this.agentScopes.get(agent) !== binding) {
        deny('session-agent-scope-unverified', action)
      }
      if (target.workspaceId === undefined && (!this.ordinary || this.ordinaryBindings.get(agent) !== this.ordinary)) {
        deny('ordinary-session-unavailable', action)
      }
      if (!this.available(accountId, target)) {
        deny('workspace-directory-unavailable', action)
      }
    }
    check()
    await this.inputOperations.get(agent)?.catch(() => {})
    await agent.whenIdle()
    check()
    if (target.workspaceId === undefined) {
      const ordinary = this.ordinaryBindings.get(agent)
      if (!ordinary || ordinary !== this.ordinary) deny('ordinary-session-unavailable', action)
      await ordinary.restore(accountId, target.sessionId, target.cwd, this.lifetime.signal)
      check()
    }
    const scope = await this.openVerifiedScope(accountId, target.cwd, this.lifetime.signal, action,
      target.workspaceId === undefined ? { privateDirectory: target.cwd } : undefined)
    let installed = false
    try {
      // The old transport is already fenced, and stays fenced if this retry loses authorization.
      await binding.scope.dispose().catch(() => this.owner.logger.warn('Could not fully release the disconnected SSH scope'))
      check()
      this.owner.userExecution.replaceDisconnected(agent, accountId, binding.scope, scope)
      binding.stopObserving()
      this.observeExecutionScope(agent, scope)
      installed = true
      wakeAcceptedPrompt(agent, true)
    } finally {
      if (!installed) await scope.dispose()
    }
  }

  private requireRestoreAuthority(accountId: string, target: RestoreTarget, callers: ReadonlySet<CheckAuthority>, action: RestoreAction): void {
    this.lifetime.signal.throwIfAborted()
    this.stopping.signal.throwIfAborted()
    const current = this.requireTarget(accountId, target.sessionId, action)
    if (current.workspaceId !== target.workspaceId || current.cwd !== target.cwd
      || ![...callers].some(check => check())) deny('session-restore-expired', action)
  }

  private async resume(accountId: string, target: RestoreTarget, callers: ReadonlySet<CheckAuthority>, action: RestoreAction): Promise<void> {
    const { sessionId, cwd } = target
    const signal = this.lifetime.signal
    const ordinary = target.workspaceId === undefined ? this.ordinary : undefined
    const sameOwner = () => {
      this.requireRestoreAuthority(accountId, target, callers, action)
      if (ordinary && this.ordinary !== ordinary) deny('ordinary-session-unavailable', action)
    }
    sameOwner()
    const existing = this.owner.agents.get(sessionId)
    if (existing !== undefined) deny('session-agent-scope-unverified', action)
    const stored = await this.owner.sessionPersistence.stat(sessionId, { signal })
    if (stored?.header.id !== sessionId || stored.header.cwd !== cwd || stored.header.origin !== undefined) {
      deny('session-storage-identity-mismatch', action)
    }
    if (ordinary) {
      sameOwner()
      await ordinary.restore(accountId, sessionId, cwd, signal)
      sameOwner()
    }
    const captured = this.directory.shutdownQueue(sessionId)
    const canRecover = captured?.accountId === accountId && captured.workspaceId === target.workspaceId && captured.cwd === cwd
      && this.available(accountId, target)
      && !this.owner.workspaceRegistry.archivedSessionIds.includes(sessionId)
    const pending = canRecover ? await this.readShutdownQueue(sessionId, captured, signal) : []
    const presets = this.presets
    await this.withExecution(accountId, cwd, signal, action, async bind => {
      sameOwner()
      const resumed = await this.owner.agents.resume({
        resumeSessionId: sessionId, signal, agentOptions: this.agentOptions(),
        setup: async (agentCtx, agent) => {
          if (agent.id !== sessionId || agent.session.header.cwd !== cwd || agent.session.header.origin !== undefined) {
            deny('session-storage-identity-mismatch', action)
          }
          sameOwner()
          bind(agentCtx, agent)
          const preset = presets?.presetForSession?.(agent.session) ?? agent.session.header.agentPreset
          if (preset !== undefined) {
            if (presets === undefined) deny('session-preset-unavailable', action)
            await presets.mount(agentCtx, (await presets.resolve(preset)).id)
          }
          if (ordinary) this.bindOrdinary(agentCtx, agent, accountId, ordinary)
          sameOwner()
          if (pending.length > 0 && this.available(accountId, target)
            && !this.owner.workspaceRegistry.archivedSessionIds.includes(sessionId)) {
            for (const { target: inbox, message } of pending) agent.inbox.append(inbox, message)
            const restoredThrough = agent.session.seq
            await this.owner.sessions.flush(agent.session)
            const confirmed = await this.owner.sessionPersistence.stat(sessionId, { signal })
            if (confirmed?.header.id !== sessionId || (confirmed.eventCount ?? -1) < restoredThrough) throw unconfirmedPrompt()
          }
          return { commit: sameOwner }
        },
      })
      if (canRecover) {
        // Setup committed an authorized, durable account queue. A browser leaving
        // while the journal is retired must not dispose the published Agent.
        this.ownExecution(accountId, resumed)
        await this.directory.forgetShutdownQueue(sessionId).catch(() => {})
        if (this.canRunRecoveredQueue(accountId, target) && !this.agentScopes.get(resumed.agent)?.scope.connectionSignal?.aborted) {
          wakeAcceptedPrompt(resumed.agent, true)
        }
        return
      }
      try {
        sameOwner()
        this.agentScopes.get(resumed.agent)?.scope.connectionSignal?.throwIfAborted()
        this.ownExecution(accountId, resumed)
        if (captured !== undefined) await this.directory.forgetShutdownQueue(sessionId).catch(() => {})
        sameOwner()
        wakeAcceptedPrompt(resumed.agent)
      } catch (error) {
        await resumed.dispose().catch(() => {})
        throw error
      }
    }, ordinary ? { privateDirectory: cwd } : undefined)
  }

  private async readShutdownQueue(sessionId: SessionId, capture: NonNullable<ReturnType<CentralSessionDirectory['shutdownQueue']>>, signal: AbortSignal) {
    const handle = await this.owner.sessionPersistence.open(sessionId, 'read', { signal })
    try {
      const { events } = await handle.read(0, undefined, { signal })
      return recoverShutdownQueue(capture, events)
    } finally { await handle.close() }
  }

  private ownExecution(accountId: string, handle: AgentHandle): void {
    this.executions.own(accountId, handle)
    this.managedHandles.set(handle.agent, handle)
  }

  private async withExecution<T>(
    accountId: string, cwd: string, signal: AbortSignal, action: SessionAction,
    operation: (bind: SetupExecution) => Promise<T>, request?: PrivateDirectoryRequest,
  ): Promise<T> {
    const scope = await this.openVerifiedScope(accountId, cwd, signal, action, request)
    let unowned = true
    try {
      return await operation((agentCtx, agent) => {
        scope.connectionSignal?.throwIfAborted()
        // One teardown follows the Agent's current binding across SSH reconnects.
        agentCtx.effect(() => () => {
          this.managed.delete(agent)
          const current = this.agentScopes.get(agent)
          this.agentScopes.delete(agent)
          current?.stopObserving()
          return (current?.scope ?? scope).dispose()
        }, 'account Session SSH scope')
        unowned = false
        this.owner.userExecution.bind(agent, accountId, scope)
        this.managed.set(agent, accountId)
        this.observeExecutionScope(agent, scope)
        installModelSelection(agentCtx)
      })
    } finally {
      if (unowned) await scope.dispose()
    }
  }

  private observeExecutionScope(agent: Agent, scope: ExecutionScope): void {
    const connectionSignal = scope.connectionSignal
    const observer = connectionSignal === undefined ? undefined : addAbortListener(connectionSignal, () => {
      if (this.agentScopes.get(agent)?.scope !== scope || agent.status !== 'running') return
      try { agent.cancel({ kind: 'hook', reason: 'Account SSH connection lost' }, { keepInbox: true }) }
      catch { this.owner.logger.warn('Could not interrupt the Agent after its account SSH connection closed') }
    })
    this.agentScopes.set(agent, { scope, stopObserving: () => observer?.[Symbol.dispose]() })
  }

  private async quiesceDeletion(accountId: string, sessionId: SessionId): Promise<void> {
    await this.restores.get(sessionId)?.operation.catch(() => {})
    const agent = this.owner.agents.get(sessionId)
    if (agent === undefined) return
    const handle = this.managedHandles.get(agent)
    if (!handle || this.managed.get(agent) !== accountId) throw new Error('Session writer is not managed by the deleting account')
    await this.inputOperations.get(agent)?.catch(() => {})
    await this.drainDescendants([agent])
    await handle.dispose()
  }

  private async drainDescendants(roots: readonly Agent[]): Promise<void> {
    const subagents = this.owner.get('subagents') as { drainDescendants(agents: readonly Agent[]): Promise<void> } | undefined
    await subagents?.drainDescendants(roots)
  }

  private async openVerifiedScope(accountId: string, cwd: string, signal: AbortSignal, action: SessionAction,
    request?: PrivateDirectoryRequest): Promise<ExecutionScope> {
    const execution = executionFor(this.owner)
    const opening = request ? AbortSignal.any([signal, AbortSignal.timeout(60000)]) : signal
    const scope = await openAgentScope(execution, accountId, opening, request)
    try {
      const relative = posix.relative(scope.home, cwd)
      if (!cwd.startsWith('/') || posix.normalize(cwd) !== cwd || /[\\\0\r\n]/.test(cwd)
        || relative === '..' || relative.startsWith('../') || posix.isAbsolute(relative)) {
        deny('workspace-directory-unavailable', action)
      }
      const fs = scope.context.get('fs')
      if (fs === undefined) throw new EnvironmentError('EXECUTION_PROVIDER_UNAVAILABLE', 'The account filesystem is unavailable')
      if (request) {
        if (scope.verifiedDirectory !== cwd || scope.home !== this.workspaceOwnership.accountHome(accountId)) {
          deny('workspace-directory-unavailable', action)
        }
      } else {
        const directory = await fs.resolve(cwd, { signal })
        if (fs.processPath(directory) !== cwd || (await fs.stat(directory, signal))?.type !== 'directory') {
          deny('workspace-directory-unavailable', action)
        }
      }
      signal.throwIfAborted()
      scope.connectionSignal?.throwIfAborted()
      return scope
    } catch (error) {
      await scope.dispose().catch(() => this.owner.logger.warn('Could not fully release the rejected SSH scope'))
      throw error
    }
  }

  private get workspaceOwnership(): WorkspaceOwnership {
    return this.owner.get(workspaceOwnershipKey) as WorkspaceOwnership
  }

  private get presets(): Presets | undefined {
    return this.owner.get('agentPresets') as Presets | undefined
  }

  private agentOptions(): AgentOptions {
    const defaults = this.owner.get('agentDefaultModel') as ModelDefaults
    return {
      get provider() { return defaults.currentSelection().provider },
      get model() { return defaults.currentSelection().model },
      get reasoningEffort() { return defaults.currentSelection().reasoningEffort },
    }
  }
}


export interface AccountSessionConfig { readonly sessionDeletion?: boolean }
export const Config: z<AccountSessionConfig> = z.object({ sessionDeletion: z.boolean().default(false) })
export const name = 'enterprise-session-controller'
export const inject = [
  ...SessionController.inject.filter(key => key !== 'attachments' && key !== 'fileUploads'),
  'sessionPersistence', 'userAuth', 'userExecution',
  workspaceOwnershipKey, centralSessionDirectoryKey,
]

/** Mount after disabling the stock session-controller row in the enterprise profile. */
export async function apply(ctx: Context, config: AccountSessionConfig = {}): Promise<void> {
  if (ctx.get('sessionController') !== undefined) {
    throw new EnvironmentError('SESSION_CONTROLLER_ALREADY_MOUNTED', 'Disable the stock SessionController before mounting the enterprise SessionController')
  }
  const directory = ctx.get(centralSessionDirectoryKey) as CentralSessionDirectory
  if (ctx.typert.getPackage(officialPackage, 'host') === undefined) ctx.typert.register(TYPERT as TypertContribution)
  await ctx.isolate('attachments').isolate('fileUploads').isolate('agents').plugin(async owner => {
    const stopping = new AbortController()
    optionalSessionAttachments(ctx, owner, stopping.signal)
    await new AccountSessionController(ctx, directory, owner, stopping).initialize(config.sessionDeletion === true)
  }).await()
}
