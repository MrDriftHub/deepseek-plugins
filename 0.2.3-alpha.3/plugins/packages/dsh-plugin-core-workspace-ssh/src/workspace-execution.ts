/** Native workspace directory preparation and short-lived filesystem access over SSH. */
import type { Context } from '@deepseek-ai/cordis'
import {
  openSshExecutionScope, openPrivilegedSshExecutionScope, type ExecutionAccount, type SshExecutionProviders, type SshExecutionScope,
} from './scope.js'
import type { FileSystem } from '@deepseek-ai/dsh-fs'
import { createAccountFiles, preparePrivate, withSessionReads, type SessionReadAccess } from './files/account-files.js'
import { assertChatDirectory } from './files/session-files.js'
import { providerForScope } from './scope.js'
import { fileOperation } from './commands/operations.js'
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
  openScope(accountId: string, signal?: AbortSignal,
    request?: { readonly prepareDefault?: boolean; readonly privateDirectory: string }): Promise<SshExecutionScope>
}

interface SessionOwnershipReader {
  hasSessionHistory(accountId: string): boolean
}

async function checkExecutionHome(
  scope: SshExecutionScope, username: string, prepareDefault: boolean, signal?: AbortSignal, privateDirectory?: string,
): Promise<void> {
  signal?.throwIfAborted()
  if (privateDirectory !== undefined) assertChatDirectory(scope.home, privateDirectory)
  const subprocess = providerForScope(scope, 'subprocess')
  const result = await subprocess.spawn({
    argv: fileOperation(['/bin/sh', '-c', checkHome, 'dsh-workspace', username, scope.home, scope.workspace,
      prepareDefault ? 'prepare-default' : 'verify-home',
      ...privateDirectory !== undefined ? [preparePrivate, privateDirectory.slice(scope.home.length + 1)] : []], scope.home),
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
    const login = assertAccountUsername(user.username)
    const reserved = usernameFor(adminId)
    if (accountId !== adminId && (login === 'root' || login === reserved)) {
      throw new EnvironmentError('EXECUTION_ACCOUNT_MISMATCH', 'Reserved account home')
    }
    // Debian reserves /home/root. Web credentials and privileges stay with the Web account.
    const username = login === 'root' ? reserved : login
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
        argv: fileOperation(['/bin/sh', '-c', provisionMember, 'dsh-member', username, '/home/' + account.username,
          '/etc/dsh/member.pub', '/etc/ssh/dsh-authorized-keys', account.accountId], undefined),
        cwd: '/', signal, graceMs: 1000,
        stdio: { stdin: 'ignore', stdout: { maxBytes: 4096 }, stderr: { maxBytes: 4096 } },
      }).done
      signal?.throwIfAborted()
      if (result.exitCode !== 0) {
        throw new EnvironmentError('WORKSPACE_PREPARATION_FAILED', 'Could not provision the account on the configured Linux host')
      }
    } finally { await root.dispose() }
  }

  const open = async (account: ExecutionAccount, request: WorkspaceRequest, privateDirectory?: string): Promise<SshExecutionScope> => {
    owner.fiber.assertActive()
    request.signal?.throwIfAborted()
    const permit = () => {
      if (accountFor(account.accountId).username !== account.username) {
        throw new EnvironmentError('WORKSPACE_ACCESS_REVOKED', 'The account may not open an SSH execution scope')
      }
    }
    permit()
    const username = usernameFor(account.accountId)
    if (request.prepareDefault === true) await prepareAccount(account, username, request.signal)
    const scope = await openSshExecutionScope(owner, account, providers)
    try {
      permit()
      const signal = scope.connectionSignal && request.signal
        ? AbortSignal.any([scope.connectionSignal, request.signal]) : scope.connectionSignal ?? request.signal
      await checkExecutionHome(scope, username, request.prepareDefault === true, signal, privateDirectory)
      owner.fiber.assertActive()
      signal?.throwIfAborted()
      permit()
      return Object.freeze({
        ...scope,
        ...(privateDirectory !== undefined && { verifiedDirectory: privateDirectory }),
        async withSessionReads<T>(signal: AbortSignal, work: (access: SessionReadAccess) => Promise<T>) {
          owner.fiber.assertActive()
          permit()
          const result = await withSessionReads(scope, username, signal, work)
          owner.fiber.assertActive()
          permit()
          return result
        },
      })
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
    async openScope(id, signal, request) {
      const account = accountFor(id)
      const privateDirectory = request?.privateDirectory
      if (request !== undefined) {
        if (privateDirectory === undefined) throw new EnvironmentError('WORKSPACE_PREPARATION_FAILED', 'Missing chat directory')
        assertChatDirectory('/home/' + account.username, privateDirectory)
      }
      return open(account, { signal, prepareDefault: request?.prepareDefault }, privateDirectory)
    },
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
  ctx.provide('platform.accountFiles', createAccountFiles(execution, deploymentAdministratorId, async () => {
    ctx.fiber.assertActive()
    const administrator = execution.identity(deploymentAdministratorId)
    return openPrivilegedSshExecutionScope(ctx, administrator, providers, 'shared-files')
  }))
}
