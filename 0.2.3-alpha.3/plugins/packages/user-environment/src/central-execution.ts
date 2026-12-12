/** Account-scoped Cordis execution providers for a centrally owned Agent. */
import { AsyncLocalStorage } from 'node:async_hooks'
import { addAbortListener } from 'node:events'
import { posix } from 'node:path'
import type { Context, Plugin } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SandboxMode } from '@deepseek-ai/dsh-sandbox'
import type { HelperLaunch } from '@deepseek-ai/dsh-ssh'
import type { ToolDispatchExecution } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-working-directory'
import z from '@deepseek-ai/schemastery'
import { AccountFileSystem, mountExecutionAdapters, providerForScope, type OrdinaryToolFiles } from './execution-adapter.js'
import type { SessionOwnershipV1 } from './central-session-state.js'
import { ordinaryService } from './ordinary-session.js'
import { assertAccountId, assertAccountUsername, usernameFor } from './policy.js'
import { EnvironmentError } from './types.js'

export interface ExecutionAccount {
  readonly accountId: string
  /** Stable server-authorized login name; never supplied by the browser. */
  readonly username: string
  /** Comes from the fixed deployment administrator UUID binding, never from a platform role. */
  readonly kind: 'member' | 'deployment-administrator'
}

/** Deployment-owned OpenSSH settings for an approved execution account. */
export interface SshExecutionTarget {
  readonly accountId: string
  /** Deployment-owned OpenSSH alias without a username. */
  readonly host: string
  readonly launch: Readonly<HelperLaunch>
  readonly helper: string
  readonly helperHash: string
}

/** The composing profile supplies the compatible official provider entries. */
export interface SshExecutionProviders {
  readonly ssh: Plugin<Omit<SshExecutionTarget, 'accountId'> & { readonly workspace: string }>
  readonly fs: Plugin
  readonly subprocess: Plugin
  readonly sandbox: Plugin
  readonly shell: Plugin
}

export interface SshExecutionScope {
  readonly context: Context
  readonly home: string
  readonly workspace: string
  readonly connectionSignal?: AbortSignal
  dispose(): Promise<void>
}

const executionProviders = ['fs', 'subprocess', 'sandbox', 'shell'] as const
const serviceKeys = ['ssh', ...executionProviders] as const
const ownedScopes = new WeakMap<SshExecutionScope, { accountId: string; closed: boolean; workload: boolean }>()
const platformTools = new Set(['plugin_manager', 'plugin_market', 'cordis_inspect_list', 'cordis_inspect_query'])
export const agentPresetsKey = 'platform.agent-presets.v1'

/** Mount only execution providers under the caller's central account lifetime. */
export async function openSshExecutionScope(
  owner: Context, account: ExecutionAccount, target: SshExecutionTarget, providers: SshExecutionProviders,
): Promise<SshExecutionScope> {
  const accountId = assertAccountId(account.accountId)
  const username = assertAccountUsername(account.username)
  const administrator = account.kind === 'deployment-administrator'
  if (!administrator && username === 'root') throw new EnvironmentError('EXECUTION_ACCOUNT_MISMATCH', 'The root home belongs only to the deployment identity')
  return openExecutionScope(owner, accountId, target, providers, {
    username: administrator ? 'root' : usernameFor(accountId), home: administrator ? '/root' : '/home/' + username, workload: true,
  })
}

/** Same-package maintenance path. This scope can never be bound to a workload Agent. */
export async function openPrivilegedSshExecutionScope(
  owner: Context, account: ExecutionAccount, target: SshExecutionTarget, providers: SshExecutionProviders,
): Promise<SshExecutionScope> {
  if (account.kind !== 'deployment-administrator') {
    throw new EnvironmentError('EXECUTION_ACCOUNT_MISMATCH', 'Only the deployment provisioner may open a privileged SSH scope')
  }
  return openExecutionScope(owner, assertAccountId(account.accountId), target, providers, {
    username: 'root', home: '/root', workload: false,
  })
}

async function openExecutionScope(
  owner: Context, accountId: string, target: SshExecutionTarget, providers: SshExecutionProviders,
  identity: { readonly username: string; readonly home: string; readonly workload: boolean },
): Promise<SshExecutionScope> {
  if (target.accountId !== accountId) {
    throw new EnvironmentError('EXECUTION_ACCOUNT_MISMATCH', 'SSH execution target belongs to another account')
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(target.host)) {
    throw new EnvironmentError('EXECUTION_ACCOUNT_MISMATCH', 'SSH execution targets require an approved alias without a username')
  }
  const { home } = identity
  const workspace = identity.workload ? home + '/default' : home
  const scope = serviceKeys.reduce((context, key) => context.isolate(key), owner)
  const { host, launch, helper, helperHash } = target
  const lifetime = { accountId, closed: false, workload: identity.workload }
  const fiber = scope.plugin(async active => {
    for (const key of serviceKeys) {
      const mounted = key === 'ssh'
        ? active.plugin(providers.ssh, { host: identity.username + '@' + host, launch, helper, helperHash, workspace })
        : active.plugin(providers[key])
      await mounted.await()
      if (active.get(key) === undefined) {
        throw new EnvironmentError('EXECUTION_PROVIDER_UNAVAILABLE', `SSH execution provider ${key} is unavailable`)
      }
    }
    active.effect(() => () => { lifetime.closed = true })
  })
  try {
    await fiber.await()
  } catch (error) {
    try { await fiber.dispose() }
    catch (cleanup) { throw new AggregateError([error, cleanup], 'SSH execution scope setup and cleanup failed') }
    throw error
  }
  const transport = fiber.ctx.get('ssh') as { readonly connectionSignal?: AbortSignal } | undefined
  const execution = Object.freeze({ context: fiber.ctx, home, workspace, connectionSignal: transport?.connectionSignal, async dispose() {
    lifetime.closed = true
    await fiber.dispose()
  } })
  ownedScopes.set(execution, lifetime)
  return execution
}

export type ExecutionProvider = typeof executionProviders[number]

export interface UserExecutionService {
  /** Bind once in the Agent's setup callback using its authenticated account id. */
  bind(agent: Agent, accountId: string, scope: SshExecutionScope): void
  /** Keep a stopped Agent and its inbox while replacing a disconnected transport. */
  replaceDisconnected(agent: Agent, accountId: string, previous: SshExecutionScope, scope: SshExecutionScope): void
  /** Return the exact live root of a verified delegation for account-side approvals. */
  delegationRoot(agent: Agent): Agent | undefined
  /** Resolve during tool execution, or supply an independently authorized Agent for a direct operation. */
  provider<Key extends ExecutionProvider>(key: Key, agent?: Agent): Context[Key]
}

const subagentExecutionKey = 'platform.subagentExecution.v1'

interface SubagentSetup {
  readonly child: Agent
  readonly root: Agent
  readonly parent: Agent | undefined
  readonly cwd: string | undefined
  readonly signal: AbortSignal
}

interface SubagentExecution {
  readonly version: 1
  setup(request: SubagentSetup, next: () => Promise<void>): Promise<void>
  deliver(request: Pick<SubagentSetup, 'child' | 'root'>, next: () => void): void
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    userExecution: UserExecutionService
    /** Enterprise Agent preset admission is protected by the platform tool guard. */
    [agentPresetsKey]: { readonly version: 1 }
    [subagentExecutionKey]: SubagentExecution
  }
}

interface AgentExecution {
  readonly agent: Agent
  readonly scope: SshExecutionScope
  readonly root?: AgentExecution
}

interface AgentExecutionContext {
  readonly binding: AgentExecution
  readonly bash?: { readonly workdir: string; directory?: string }
  readonly files?: OrdinaryToolFiles
}

/** Optional public skill catalog. Only the selected, model-invocable
 * instruction file may be loaded outside an ordinary Session directory. */
interface SkillCatalog {
  list(options: { scope: Agent; cwd: string; signal: AbortSignal }): Promise<readonly {
    readonly name: string
    readonly path?: string
    readonly invocation: { readonly modelInvocable: boolean }
  }[]>
}

function ordinaryBinding({ agent, scope }: AgentExecution): boolean {
  const { accountId } = requireReadyScope(scope)
  const owners = agent.ctx.get('platform.sessionOwnership.v1') as SessionOwnershipV1 | undefined
  if (owners?.ownsSession(accountId, agent.id)) return owners.isOrdinarySession(accountId, agent.id)
  // Before publication and during withdrawal a reserved Session must never
  // gain project capabilities just because its ownership row is unavailable.
  const cwd = agent.session?.header?.cwd
  return cwd !== undefined && cwd.startsWith(scope.home + '/.tmp/') && posix.basename(cwd) === agent.id
}

function requireReadyScope(scope: SshExecutionScope) {
  const lifetime = ownedScopes.get(scope)
  if (!lifetime || !lifetime.workload || lifetime.closed || scope.connectionSignal?.aborted
    || serviceKeys.some(key => scope.context.get(key) === undefined)) {
    throw new EnvironmentError('EXECUTION_SCOPE_UNAVAILABLE', 'The account SSH execution scope is unavailable')
  }
  return lifetime
}

class UserExecution implements UserExecutionService {
  private readonly bindings = new WeakMap<Agent, AgentExecution>()
  private readonly callers = new WeakMap<Context['fiber'], Agent>()
  private readonly current = new AsyncLocalStorage<AgentExecutionContext>()
  private closed = false

  constructor(private readonly adapterMode?: () => SandboxMode) {}

  bind(agent: Agent, accountId: string, scope: SshExecutionScope): void {
    this.assertOpen()
    this.validateScope(accountId, scope)
    this.installBinding({ agent, scope })
  }

  private installBinding(binding: AgentExecution): void {
    const { agent } = binding
    agent.ctx.fiber.assertActive()
    const agents = agent.ctx.get('agents')
    const caller = agent.ctx.fiber
    if (this.bindings.has(agent) || this.callers.has(caller) || agents === undefined || agents.get(agent.id) !== undefined) {
      throw new EnvironmentError('EXECUTION_AGENT_ALREADY_BOUND', 'Bind the execution scope once before publishing the Agent')
    }
    agent.ctx.effect(() => () => {
      this.bindings.delete(agent)
      this.callers.delete(caller)
    }, 'user-execution: agent binding')
    this.bindings.set(agent, binding)
    this.callers.set(caller, agent)
  }

  delegationRoot(agent: Agent): Agent | undefined {
    const binding = this.bindings.get(agent)
    if (binding?.root === undefined || this.closed || !this.isCurrent(binding)
      || agent.ctx.get('agents')?.get(agent.id) !== agent) return
    try { requireReadyScope(binding.scope) }
    catch { return }
    return binding.root.agent
  }

  async setupSubagent({ child, root, parent, cwd, signal }: SubagentSetup, next: () => Promise<void>): Promise<void> {
    const binding = this.liveRootBinding(root)
    const parentBinding = parent === undefined ? undefined : this.bindings.get(parent)
    if (child.session.header.origin !== 'subagent' || (parent !== undefined && (
      parent.ctx.get('agents')?.get(parent.id) !== parent || child.session.header.parentSession !== parent.id
      || parentBinding === undefined || (parentBinding.root ?? parentBinding) !== binding
    ))) {
      throw new EnvironmentError('EXECUTION_AGENT_MISMATCH', 'The delegated Agent does not belong to this execution scope')
    }

    const workingDirectory = child.ctx.get('workingDirectory')
    const directory = cwd ?? workingDirectory?.get(child.session)
    const workspace = root.session.header.cwd
    if (directory === undefined || workspace === undefined || !posix.isAbsolute(directory)
      || posix.normalize(directory) !== directory || /[\\\0\r\n]/.test(directory)) {
      throw new EnvironmentError('EXECUTION_SCOPE_UNAVAILABLE', 'The delegated Agent directory is unavailable')
    }
    const fs = providerForScope(binding.scope, 'fs')
    const workspaceTarget = await fs.resolve(workspace, { signal })
    const directoryTarget = await fs.resolve(directory, { signal })
    if (fs.processPath(workspaceTarget) !== workspace || !fs.contains(workspaceTarget, directoryTarget)
      || (await fs.stat(directoryTarget, signal))?.type !== 'directory') {
      throw new EnvironmentError('EXECUTION_SCOPE_UNAVAILABLE', 'The delegated Agent directory is outside its account workspace or unavailable')
    }
    signal.throwIfAborted()
    if (this.liveRootBinding(root) !== binding) {
      throw new EnvironmentError('EXECUTION_SCOPE_UNAVAILABLE', 'The account execution scope changed during delegated Agent setup')
    }
    const delegated = { agent: child, scope: binding.scope, root: binding }
    this.installBinding(delegated)
    this.observeDelegatedScope(delegated)
    return this.current.run({ binding: delegated }, next)
  }

  deliverSubagent({ child, root }: Pick<SubagentSetup, 'child' | 'root'>, next: () => void): void {
    const rootBinding = this.liveRootBinding(root)
    if (child === root) {
      this.current.run({ binding: rootBinding }, next)
      return
    }
    let delegated = this.bindings.get(child)
    if (delegated?.root?.agent !== root || child.ctx.get('agents')?.get(child.id) !== child) {
      throw new EnvironmentError('EXECUTION_AGENT_MISMATCH', 'The delegated Agent does not belong to this execution scope')
    }
    if (delegated.root !== rootBinding) {
      if (child.status !== 'idle' || delegated.scope.connectionSignal?.aborted !== true) {
        throw new EnvironmentError('EXECUTION_SCOPE_UNAVAILABLE', 'The delegated Agent has a stale execution scope')
      }
      // A reconnect can rebind an idle child to the same verified root and account.
      delegated = { agent: child, scope: rootBinding.scope, root: rootBinding }
      this.bindings.set(child, delegated)
      this.observeDelegatedScope(delegated)
    }
    this.current.run({ binding: delegated }, next)
  }

  private observeDelegatedScope(binding: AgentExecution): void {
    const { agent, scope } = binding
    if (scope.connectionSignal === undefined) return
    const listener = addAbortListener(scope.connectionSignal, () => {
      if (this.bindings.get(agent) === binding && agent.status === 'running') {
        try { agent.cancel({ kind: 'hook', reason: 'Account SSH connection lost' }, { keepInbox: true }) }
        catch { agent.ctx.logger.warn('Could not interrupt the delegated Agent after its account SSH connection closed') }
      }
    })
    agent.ctx.effect(() => () => listener[Symbol.dispose](), 'user-execution: delegated SSH lifetime')
  }

  private liveRootBinding(root: Agent): AgentExecution {
    this.assertOpen()
    const binding = this.bindings.get(root)
    if (binding === undefined || binding.root !== undefined || root.ctx.get('agents')?.get(root.id) !== root) {
      throw new EnvironmentError('EXECUTION_AGENT_UNBOUND', 'The delegation root has no active account execution scope')
    }
    if (ordinaryBinding(binding) || this.current.getStore()?.files !== undefined) {
      throw new EnvironmentError('EXECUTION_SCOPE_UNAVAILABLE', '普通对话不支持子智能体。')
    }
    return binding
  }

  private isCurrent(binding: AgentExecution): boolean {
    return this.bindings.get(binding.agent) === binding && (binding.root === undefined || (
      this.bindings.get(binding.root.agent) === binding.root
      && binding.root.agent.ctx.get('agents')?.get(binding.root.agent.id) === binding.root.agent
    ))
  }

  replaceDisconnected(agent: Agent, accountId: string, previous: SshExecutionScope, scope: SshExecutionScope): void {
    this.assertOpen()
    const binding = this.bindings.get(agent)
    if (binding?.scope !== previous || previous.connectionSignal?.aborted !== true
      || agent.status !== 'idle' || agent.ctx.get('agents')?.get(agent.id) !== agent) {
      throw new EnvironmentError('EXECUTION_SCOPE_UNAVAILABLE', 'Only the stopped Agent with this disconnected SSH scope can reconnect')
    }
    agent.ctx.fiber.assertActive()
    if (ownedScopes.get(previous)?.accountId !== accountId || scope.home !== previous.home || scope.workspace !== previous.workspace) {
      throw new EnvironmentError('EXECUTION_ACCOUNT_MISMATCH', 'The replacement SSH scope must belong to the same account and workspace')
    }
    this.validateScope(accountId, scope)
    // A tool retaining the old AsyncLocalStorage route fails the binding identity check.
    this.bindings.set(agent, { agent, scope })
  }

  private validateScope(accountId: string, scope: SshExecutionScope): void {
    if (requireReadyScope(scope).accountId !== assertAccountId(accountId)) {
      throw new EnvironmentError('EXECUTION_ACCOUNT_MISMATCH', 'Agent and SSH execution accounts do not match')
    }
    const mode = this.adapterMode?.()
    if (mode !== undefined && (
      providerForScope(scope, 'shell').sandboxMode !== mode || providerForScope(scope, 'fs').sandboxMode !== mode
    )) {
      throw new EnvironmentError('EXECUTION_PROVIDER_MODE_MISMATCH', 'The SSH providers do not match the advertised sandbox modes')
    }
  }

  provider<Key extends ExecutionProvider>(key: Key, agent?: Agent): Context[Key] {
    if (!executionProviders.includes(key)) {
      throw new EnvironmentError('EXECUTION_PROVIDER_UNAVAILABLE', 'The requested execution provider is unavailable')
    }
    const binding = this.requireBinding(agent)
    if (this.current.getStore()?.files !== undefined) {
      // The direct service must not expose a raw SSH provider to a tool.
      const fs = key === 'fs' ? binding.agent.ctx.get(key) : undefined
      if (!(fs instanceof AccountFileSystem)) throw new EnvironmentError('EXECUTION_PROVIDER_UNAVAILABLE', '普通对话无法直接调用 SSH 执行服务。')
      return fs
    }
    return providerForScope(binding.scope, key)
  }

  dispatch<T>(agent: Agent, next: () => Promise<T>): Promise<T> {
    const binding = this.requireBinding(agent)
    return this.current.run(this.current.getStore() ?? { binding }, next)
  }

  dispatchTool<T>(exec: ToolDispatchExecution, next: () => Promise<T>): Promise<T> {
    const outer = this.current.getStore()
    if (exec.agent === undefined) {
      // Nested unscoped calls may not inherit the registry's read access.
      return outer?.files?.catalog
        ? this.current.run({ binding: outer.binding, files: { ...outer.files, catalog: undefined } }, next)
        : next()
    }
    const binding = this.requireBinding(exec.agent)
    if (outer?.files !== undefined || ordinaryBinding(binding)) {
      const { agent, scope } = binding
      const { accountId } = requireReadyScope(scope)
      const root = agent.ctx.get('workingDirectory')?.get(agent.session) ?? agent.session.header.cwd
      if (!root || !ordinaryService(agent.ctx)?.accepts(accountId, agent.id, root)
        || !root.startsWith(scope.home + '/.tmp/') || posix.basename(root) !== agent.id
        || posix.normalize(root) !== root || (outer?.files && outer.files.root !== root)) {
        throw new EnvironmentError('EXECUTION_SCOPE_UNAVAILABLE', '普通对话的文件目录暂不可用。')
      }
      const files = { root, signal: exec.signal }
      if (exec.name === 'skill' && exec.definition?.name === 'skill') {
        return this.dispatchSkill(binding, files, exec.arguments, next)
      }
      return this.current.run({ binding, files }, next)
    }
    const args = exec.arguments as { workdir?: unknown } | undefined | null
    const workdir = this.adapterMode !== undefined && process.platform === 'win32' && exec.name === 'bash' ? args?.workdir : undefined
    return this.current.run({ binding, ...(typeof workdir === 'string' ? { bash: { workdir } } : {}) }, next)
  }

  private async dispatchSkill<T>(binding: AgentExecution, files: OrdinaryToolFiles, args: unknown, next: () => Promise<T>): Promise<T> {
    const scope = binding.agent
    const skills = scope.ctx.get('skills') as SkillCatalog | undefined
    const name = (args as { name?: unknown } | undefined | null)?.name
    let path: string | undefined
    if (skills && typeof name === 'string') {
      // Catalog discovery runs under the same account as pre-step. The tool
      // itself never inherits the catalog provider's access to its roots.
      const entries = await this.current.run({ binding }, () => skills.list({ scope, cwd: files.root, signal: files.signal }))
      path = entries.find(s => s.name === name && s.invocation.modelInvocable)?.path
      files.signal.throwIfAborted()
      if (this.requireBinding(scope) !== binding) throw new EnvironmentError('EXECUTION_SCOPE_UNAVAILABLE', '普通对话的执行连接已变更。')
    }
    return this.current.run({ binding, files: { ...files, catalog: { path } } }, next)
  }

  async accessWorkingDirectory(agent: Agent, path: string | null, next: () => Promise<string>): Promise<string> {
    const directory = await this.dispatch(agent, next)
    const bash = this.current.getStore()?.bash
    if (path === null && bash !== undefined) bash.directory = directory
    return directory
  }

  bashWorkdir(): string | undefined {
    const bash = this.current.getStore()?.bash
    if (bash === undefined) return undefined
    // The Bash tool joins relative paths with the Host separator. Use the exact
    // directory that its official validation returned for this invocation.
    if (posix.isAbsolute(bash.workdir)) return bash.workdir
    if (bash.directory === undefined || !posix.isAbsolute(bash.directory)) {
      throw new EnvironmentError('EXECUTION_SCOPE_UNAVAILABLE', 'The Bash working directory is unavailable')
    }
    return posix.resolve(bash.directory, bash.workdir)
  }

  scopeFor(caller: Context): SshExecutionScope {
    // Cordis preserves the consumer fiber when the official terminal controller reads agent.ctx providers.
    return this.requireBinding(this.callers.get(caller.fiber)).scope
  }

  toolFiles(): OrdinaryToolFiles | undefined {
    return this.current.getStore()?.files
  }

  close(): void { this.closed = true }

  private assertOpen(): void {
    if (this.closed) throw new EnvironmentError('EXECUTION_SCOPE_UNAVAILABLE', 'The central execution service is unavailable')
  }

  private requireBinding(agent?: Agent): AgentExecution {
    this.assertOpen()
    const current = this.current.getStore()?.binding
    if (current !== undefined && agent !== undefined && current.agent !== agent) {
      throw new EnvironmentError('EXECUTION_AGENT_MISMATCH', 'The active tool cannot use another Agent execution scope')
    }
    const binding = current ?? (agent === undefined ? undefined : this.bindings.get(agent))
    if (binding === undefined || !this.isCurrent(binding)) {
      throw new EnvironmentError('EXECUTION_AGENT_UNBOUND', 'The Agent has no active SSH execution binding')
    }
    requireReadyScope(binding.scope)
    return binding
  }
}

export const name = 'central-execution'
export const inject = ['agents', 'tools']

export interface Config {
  /** Replaces the stock local execution providers in this enterprise composition. */
  officialProviders?: boolean
}

export const Config: z<Config> = z.object({ officialProviders: z.boolean().default(false) })

function defaultSandboxMode(ctx: Context): SandboxMode {
  const mode: SandboxMode | undefined = ctx.get('sandboxPolicy')?.defaultMode
  if (mode === undefined) {
    throw new EnvironmentError('EXECUTION_PROVIDER_UNAVAILABLE', 'The deployment sandbox policy is unavailable')
  }
  return mode
}

/** Mount the enterprise Agent execution dispatch with its native tool lifecycle. */
export async function apply(ctx: Context, config: Config = {}): Promise<void> {
  const mode = config.officialProviders === true ? () => defaultSandboxMode(ctx) : undefined
  const execution = new UserExecution(mode)
  if (mode !== undefined) {
    const adapters = ctx.inject(['sandboxPolicy'], providerContext => {
      mountExecutionAdapters(providerContext, mode, caller => execution.scopeFor(caller), () => execution.bashWorkdir(),
        () => execution.toolFiles())
    })
    await adapters.await()
    // These tools operate on the central platform, including calls with no account Agent.
    // Browser administration uses its separately authorized API.
    ctx.tools.guard(exec => platformTools.has(exec.name)
      ? 'Platform management tools are unavailable in account execution.' : undefined)
    ctx.provide(agentPresetsKey, Object.freeze({ version: 1 as const }))
    ctx.provide(subagentExecutionKey, Object.freeze<SubagentExecution>({
      version: 1,
      setup: (request, next) => execution.setupSubagent(request, next),
      deliver: (request, next) => execution.deliverSubagent(request, next),
    }))
    // The prompt builder and browser terminal validate the working directory outside of tool execution.
    ctx.on('working-directory/access', ({ agent, path }, next) => execution.accessWorkingDirectory(agent, path, next), { prepend: true })
    // Workspace instructions and skill discovery run during pre-step, before tool invocation.
    ctx.on('agent/pre-step', ({ agent }, next) => execution.dispatch(agent, next), { prepend: true })
  }
  ctx.provide('userExecution', execution)
  ctx.on('tools/execute', (exec, next) => execution.dispatchTool(exec, next), { prepend: true })
  ctx.effect(() => () => execution.close(), 'user-execution: dispatch lifetime')
}
