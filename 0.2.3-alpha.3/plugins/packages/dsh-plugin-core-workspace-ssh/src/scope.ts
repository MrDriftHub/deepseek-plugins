import type {} from '@deepseek-ai/dsh-shell'
import { operations } from './commands/operations.js'
import type { Context, Plugin } from '@deepseek-ai/cordis'
import { assertAccountId, assertAccountUsername, usernameFor } from './account/policy.js'
import { EnvironmentError } from './types.js'
import type { SessionReadAccess } from './files/account-files.js'

export interface ExecutionAccount {
  readonly accountId: string
  /** Stable server-authorized login name; never supplied by the browser. */
  readonly username: string
  /** Comes from the fixed deployment administrator UUID binding, never from a platform role. */
  readonly kind: 'member' | 'deployment-administrator'
}

/** All providers share the SSH identity of this account scope. */
export interface SshExecutionProviders {
  readonly ssh: Plugin<{ readonly username: string; readonly workspace: string; readonly accountHome?: string }>
  readonly fs: Plugin
  readonly subprocess: Plugin
  readonly sandbox: Plugin
  readonly shell: Plugin
}

export interface SshExecutionScope {
  readonly accountId: string
  readonly operations: typeof operations
  readonly context: Context
  readonly home: string
  readonly workspace: string
  /** Set only for an ordinary session after a successful pinned private directory walk. */
  readonly verifiedDirectory?: string
  readonly connectionSignal?: AbortSignal
  withSessionReads?<T>(signal: AbortSignal, work: (access: SessionReadAccess) => Promise<T>): Promise<T>
  dispose(): Promise<void>
}

const executionProviders = ['fs', 'subprocess', 'sandbox', 'shell'] as const
const serviceKeys = ['ssh', ...executionProviders] as const
/** Mount only execution providers under the caller's central account lifetime. */
export async function openSshExecutionScope(
  owner: Context, account: ExecutionAccount, providers: SshExecutionProviders,
): Promise<SshExecutionScope> {
  const accountId = assertAccountId(account.accountId)
  const username = assertAccountUsername(account.username)
  if (username === 'root') throw new EnvironmentError('EXECUTION_ACCOUNT_MISMATCH', 'Root is not a workspace identity')
  return openExecutionScope(owner, accountId, providers, {
    username: usernameFor(accountId), home: '/home/' + username, workload: true,
  })
}

/** Same-package maintenance path. This scope can never be bound to a workload Agent. */
export async function openPrivilegedSshExecutionScope(
  owner: Context, account: ExecutionAccount, providers: SshExecutionProviders, purpose: 'maintenance' | 'shared-files' = 'maintenance',
): Promise<SshExecutionScope> {
  if (account.kind !== 'deployment-administrator') {
    throw new EnvironmentError('EXECUTION_ACCOUNT_MISMATCH', 'Only the deployment provisioner may open a privileged SSH scope')
  }
  return openExecutionScope(owner, assertAccountId(account.accountId), providers, {
    username: 'root', home: '/root', workload: false, sharedFiles: purpose === 'shared-files',
  })
}

async function openExecutionScope(
  owner: Context, accountId: string, providers: SshExecutionProviders,
  identity: { readonly username: string; readonly home: string; readonly workload: boolean; readonly sharedFiles?: boolean },
): Promise<SshExecutionScope> {
  const { home } = identity
  const workspace = identity.workload ? home + '/default' : home
  // Never forward provider errors, which may contain endpoint details, paths or credentials.
  function report(action: 'ssh.scope.open' | 'ssh.connection.closed', code: string, failure?: unknown) {
    try {
      const events = owner.get('monitoring.events') as { record(input: object): void | Promise<void> } | undefined
      const pending = events?.record({
        action, source: 'Server', origin: 'ssh', targetType: 'ssh', outcome: 'failure', code,
        actorType: identity.workload ? 'user' : 'system', actorId: identity.workload ? accountId : 'system',
        // The host logger may already have observed the same exception. A
        // non-enumerable membership test lets it prove identity without
        // exposing the provider error, its cause or connection configuration.
        ...(failure instanceof Error && { errorIdentity: new WeakSet([failure]) }),
        error: { code, message: action === 'ssh.scope.open' ? 'SSH 执行环境准备失败' : 'SSH 连接意外断开' },
      })
      if (pending) void pending.catch(() => {})
    } catch { /* Monitoring must never change the SSH or cleanup result. */ }
  }
  const scope = serviceKeys.reduce((context, key) => context.isolate(key), owner)
  const lifetime = new AbortController()
  const fiber = scope.plugin(async active => {
    for (const key of serviceKeys) {
      const mounted = key === 'ssh'
        ? active.plugin(providers.ssh, { username: identity.username, workspace, ...(identity.workload || identity.sharedFiles ? { accountHome: home } : {}) })
        : active.plugin(providers[key])
      await mounted.await()
      if (active.get(key) === undefined) {
        throw new EnvironmentError('EXECUTION_PROVIDER_UNAVAILABLE', `SSH execution provider ${key} is unavailable`)
      }
    }
    active.effect(() => () => { lifetime.abort() })
  })
  try {
    await fiber.await()
  } catch (error) {
    const code = error instanceof EnvironmentError && ['EXECUTION_PROVIDER_UNAVAILABLE', 'WORKSPACE_EXECUTION_CONFIG'].includes(error.code)
      ? error.code : error instanceof Error && error.name === 'TimeoutError' ? 'TIMEOUT' : 'SSH_CONNECTION_FAILED'
    report('ssh.scope.open', code, error)
    try { await fiber.dispose() }
    catch (cleanup) { throw new AggregateError([error, cleanup], 'SSH execution scope setup and cleanup failed') }
    throw error
  }
  const transport = fiber.ctx.get('ssh') as { readonly connectionSignal?: AbortSignal } | undefined
  const disconnected = () => {
    if (!lifetime.signal.aborted) report('ssh.connection.closed', 'SSH_CONNECTION_CLOSED')
  }
  if (transport?.connectionSignal?.aborted) disconnected()
  else transport?.connectionSignal?.addEventListener('abort', disconnected, { once: true, signal: lifetime.signal })
  return Object.freeze({
    accountId, context: fiber.ctx, home, workspace, operations,
    connectionSignal: transport?.connectionSignal
      ? AbortSignal.any([lifetime.signal, transport.connectionSignal]) : lifetime.signal,
    async dispose() {
      lifetime.abort()
      await fiber.dispose()
    },
  })
}

export type ExecutionProvider = typeof executionProviders[number]

export function providerForScope<Key extends ExecutionProvider>(scope: SshExecutionScope, key: Key): Context[Key] {
  const provider = scope.context.get(key)
  if (provider === undefined) {
    throw new EnvironmentError('EXECUTION_PROVIDER_UNAVAILABLE', 'The requested execution provider is unavailable')
  }
  return provider
}
