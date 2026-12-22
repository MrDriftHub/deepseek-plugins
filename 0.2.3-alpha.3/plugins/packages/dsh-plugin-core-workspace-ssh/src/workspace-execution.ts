/** Native workspace directory preparation and short-lived filesystem access over SSH. */
import type { Context } from '@deepseek-ai/cordis'
import {
  openSshExecutionScope, openPrivilegedSshExecutionScope, type ExecutionAccount, type SshExecutionProviders, type SshExecutionScope,
} from './scope.js'
import type { FileSystem } from '@deepseek-ai/dsh-fs'
import { createAccountFiles } from './files/account-files.js'
import { providerForScope } from './scope.js'
import { checkHome, provisionMember } from './account/home-commands.js'
import { createMemberHomeArchive, memberHomeArchiveKey } from './account/member-home-archive.js'
import { assertAccountId, assertAccountUsername, usernameFor } from './account/policy.js'
import { EnvironmentError } from './types.js'
import { readSshDeployment } from './deployment.js'

export const name = 'workspace-execution'
export const workspaceExecutionKey = 'platform.workspaceExecution'
const sessionOwnershipKey = 'platform.sessionOwnership'
export const inject = ['sandboxPolicy', 'userAuth', sessionOwnershipKey]

interface WorkspaceRequest {
  readonly prepareDefault?: boolean
  readonly signal?: AbortSignal
}

const workspaceOwnershipKey = 'platform.workspaceOwnership'
interface WorkspaceOwnership {
  accountHome(accountId: string): string | undefined
}

interface CentralWorkspaceAccess {
  readonly account: ExecutionAccount
  readonly fs: Pick<FileSystem, 'resolve' | 'processPath' | 'stat'>
}

export interface WorkspaceExecution {
  identity(accountId: string): ExecutionAccount
  hasSessionHistory(accountId: string): Promise<boolean>
  execution(accountId: string, request?: WorkspaceRequest): Promise<CentralWorkspaceAccess & {
    release(): Promise<void>
  }>
  /** The caller owns the scope and chooses a previously authorized working directory for the Agent. */
  openScope(accountId: string, signal?: AbortSignal): Promise<SshExecutionScope>
}

interface SessionOwnershipReader {
  hasSessionHistory(accountId: string): boolean
}

async function checkExecutionHome(
  scope: SshExecutionScope, username: string, prepareDefault: boolean, signal?: AbortSignal,
): Promise<void> {
  const subprocess = providerForScope(scope, 'subprocess')
  const result = await subprocess.spawn({
    argv: ['/bin/sh', '-c', checkHome, 'dsh-workspace', username, scope.home, scope.workspace,
      prepareDefault ? 'prepare-default' : 'verify-home'],
    cwd: '/',
    signal,
    graceMs: 1000,
    stdio: { stdin: 'ignore', stdout: { maxBytes: 4096 }, stderr: { maxBytes: 4096 } },
  }).done
  signal?.throwIfAborted()
  if (result.exitCode === 20) {
    throw new EnvironmentError('EXECUTION_IDENTITY_MISMATCH', 'The SSH login does not own the expected private Linux home')
  }
  if (result.exitCode !== 0) {
    throw new EnvironmentError('WORKSPACE_PREPARATION_FAILED', 'Could not prepare the account workspace directory')
  }
}

/** The caller supplies deployment configuration and an authoritative history reader. */
export function createWorkspaceExecution(
  owner: Context,
  deploymentAdministratorId: string,
  history: SessionOwnershipReader,
  providers: SshExecutionProviders,
  authorizedUser: (accountId: string) => { readonly id: string; readonly username: string } | undefined,
): WorkspaceExecution {
  const adminId = assertAccountId(deploymentAdministratorId)

  const accountFor = (id: string): ExecutionAccount => {
    const accountId = assertAccountId(id)
    const user = authorizedUser(accountId)
    if (user === undefined || user.id !== accountId) throw new EnvironmentError('WORKSPACE_ACCESS_REVOKED', 'The account may not open an SSH execution scope')
    const username = assertAccountUsername(user.username)
    if (accountId !== adminId && username === 'root') throw new EnvironmentError('EXECUTION_ACCOUNT_MISMATCH', 'The root home belongs only to the deployment identity')
    return Object.freeze({ accountId, username, kind: accountId === adminId ? 'deployment-administrator' : 'member' })
  }

  const prepareAccount = async (account: ExecutionAccount, username: string, signal?: AbortSignal): Promise<void> => {
    if (history.hasSessionHistory(account.accountId)) {
      throw new EnvironmentError('WORKSPACE_PREPARATION_FAILED', 'The account is not authorized for first-use workspace preparation')
    }
    const root = await openPrivilegedSshExecutionScope(owner, accountFor(adminId), providers)
    try {
      signal?.throwIfAborted()
      if (accountFor(account.accountId).username !== account.username) throw new EnvironmentError('WORKSPACE_PREPARATION_FAILED', 'Workspace preparation authorization changed')
      const result = await providerForScope(root, 'subprocess').spawn({
        argv: ['/bin/sh', '-c', provisionMember, 'dsh-member', username, '/home/' + account.username,
          '/etc/dsh/member.pub', '/etc/ssh/dsh-authorized-keys', account.accountId],
        cwd: '/', signal, graceMs: 1000,
        stdio: { stdin: 'ignore', stdout: { maxBytes: 4096 }, stderr: { maxBytes: 4096 } },
      }).done
      signal?.throwIfAborted()
      if (result.exitCode !== 0) {
        throw new EnvironmentError('WORKSPACE_PREPARATION_FAILED', 'Could not provision the account on the configured Linux host')
      }
    } finally { await root.dispose() }
  }

  const open = async (account: ExecutionAccount, request: WorkspaceRequest): Promise<SshExecutionScope> => {
    owner.fiber.assertActive()
    request.signal?.throwIfAborted()
    const permit = () => {
      if (accountFor(account.accountId).username !== account.username) {
        throw new EnvironmentError('WORKSPACE_ACCESS_REVOKED', 'The account may not open an SSH execution scope')
      }
    }
    permit()
    const administrator = account.kind === 'deployment-administrator'
    const username = administrator ? 'root' : usernameFor(account.accountId)
    if (!administrator && request.prepareDefault === true) await prepareAccount(account, username, request.signal)
    const scope = await openSshExecutionScope(owner, account, providers)
    try {
      await checkExecutionHome(scope, username, request.prepareDefault === true, request.signal)
      permit()
      return scope
    } catch (error) {
      try { await scope.dispose() }
      catch (cleanup) { throw new AggregateError([error, cleanup], 'Workspace preparation and SSH cleanup failed') }
      throw error
    }
  }

  const service: WorkspaceExecution = {
    identity: accountFor,
    async hasSessionHistory(id) {
      owner.fiber.assertActive()
      return history.hasSessionHistory(assertAccountId(id))
    },
    async execution(id, request = {}) {
      const account = accountFor(id)
      const scope = await open(account, request)
      const fs = () => providerForScope(scope, 'fs')
      return {
        account,
        fs: {
          resolve: (...args) => fs().resolve(...args),
          processPath: (...args) => fs().processPath(...args),
          stat: (...args) => fs().stat(...args),
        },
        release: () => scope.dispose(),
      }
    },
    openScope: (id, signal) => open(accountFor(id), { signal }),
  }
  return Object.freeze(service)
}

export async function apply(ctx: Context): Promise<void> {
  const deploymentAdministratorId = process.env.DSH_AUTH_DEPLOYMENT_ADMIN_ID
  if (deploymentAdministratorId === undefined) {
    throw new EnvironmentError('WORKSPACE_EXECUTION_CONFIG', 'The native deployment administrator id is required')
  }
  const history = ctx.get(sessionOwnershipKey) as SessionOwnershipReader | undefined
  if (typeof history?.hasSessionHistory !== 'function') {
    throw new EnvironmentError('WORKSPACE_EXECUTION_CONFIG', 'Authoritative session history is unavailable')
  }
  const deployment = await readSshDeployment(process.env)
  const { nativeProviders } = await import('./native/index.js')
  const homeOf = (id: string) => (ctx.get(workspaceOwnershipKey) as WorkspaceOwnership | undefined)?.accountHome(id)
  const authorize = (id: string) => (ctx.get('userAuth') as { authorizeUser(id: string, capability: 'system.self.access'):
    { user: { id: string; username: string } } | undefined })?.authorizeUser(id, 'system.self.access')?.user

  // Keep the Web profile available without SSH. A missing target never runs commands locally.
  const providers = nativeProviders(deployment)
  const execution = createWorkspaceExecution(ctx, deploymentAdministratorId, history, providers, authorize)
  const archiveDirectory = process.env.DSH_SSH_ARCHIVE_DIRECTORY?.trim()
  if (archiveDirectory && deployment) {
    ctx.provide(memberHomeArchiveKey, createMemberHomeArchive(ctx, deploymentAdministratorId, archiveDirectory, providers, homeOf))
  }
  ctx.provide(workspaceExecutionKey, execution)
  ctx.provide('platform.accountFiles', createAccountFiles(execution, deploymentAdministratorId))
}
