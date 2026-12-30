/** Public capability shapes consumed by the workspace controller. */
import type { Context } from '@deepseek-ai/cordis'
import type { SubprocessSpawnSpec } from '@deepseek-ai/dsh-subprocess'
import { assertAccountId } from '../account/policy.js'
import { EnvironmentError } from '../types.js'
import type { CentralWorkspaceOptions } from '../workspace/central-workspaces.js'
import type { WorkspaceSearchExecutable } from '../files/workspace-file-search.js'
import type { SessionReadAccess } from '../attachments/session-files.js'

export const workspaceExecutionKey = 'platform.workspaceExecution'

export interface ExecutionAccount {
  readonly accountId: string
  /** Stable server-authorized login name; never supplied by the browser. */
  readonly username: string
  /** Comes from the fixed deployment administrator UUID binding, never from a platform role. */
  readonly kind: 'member' | 'deployment-administrator'
}

export interface ExecutionScope {
  readonly accountId: string
  readonly operations: FileOperations
  readonly context: Context
  readonly home: string
  readonly workspace: string
  readonly connectionSignal?: AbortSignal
  readonly verifiedDirectory?: string
  withSessionReads?<T>(signal: AbortSignal, work: (access: SessionReadAccess) => Promise<T>): Promise<T>
  dispose(): Promise<void>
}

export interface PrivateDirectoryRequest {
  readonly privateDirectory: string
  readonly prepareDefault?: boolean
}

export interface WorkspaceExecution extends CentralWorkspaceOptions {
  openScope(accountId: string, signal?: AbortSignal, request?: PrivateDirectoryRequest): Promise<ExecutionScope>
}

/** A half-mounted or incomplete provider must never grant execution access. */
export function executionFor(ctx: Context): WorkspaceExecution | undefined {
  const service = ctx.get(workspaceExecutionKey) as WorkspaceExecution | undefined
  if (typeof service?.openScope === 'function' && typeof service.identity === 'function'
    && typeof service.execution === 'function' && typeof service.hasSessionHistory === 'function') return service
}

// Agent, picker and file requests all cross the same provider boundary.
export async function openAccountScope(provider: Pick<WorkspaceExecution, 'openScope'> | undefined,
  accountId: string, signal?: AbortSignal, request?: PrivateDirectoryRequest): Promise<ExecutionScope> {
  assertAccountId(accountId)
  if (typeof provider?.openScope !== 'function') {
    throw new EnvironmentError('EXECUTION_PROVIDER_UNAVAILABLE', 'Account execution is unavailable')
  }
  signal?.throwIfAborted()
  const scope = await provider.openScope(accountId, signal, request)
  try {
    if (scope.accountId !== accountId) {
      throw new EnvironmentError('EXECUTION_ACCOUNT_MISMATCH', 'Execution scope belongs to another account')
    }
    if (request && scope.verifiedDirectory !== request.privateDirectory) {
      throw new EnvironmentError('WORKSPACE_PREPARATION_FAILED', 'The private session directory was not verified')
    }
    signal?.throwIfAborted()
    scope.connectionSignal?.throwIfAborted()
    return scope
  } catch (error) {
    await scope.dispose()
    throw error
  }
}

export interface FileOperations {
  releaseOffice(home: string, file: string, version: string): string[]
  read(home: string, path: string, start: string, length: string): string[]
  createChild(home: string, directory: string, name: string): string[]
  search(search: WorkspaceSearchExecutable, spec: SubprocessSpawnSpec): SubprocessSpawnSpec
}

export const memberHomeArchiveKey = 'platform.memberHomeArchive'

export interface MemberHomeArchive {
  archive(accountId: string, revision: number, permit: () => void, signal: AbortSignal): Promise<string | null>
  purge(accountId: string, revision: number, digest: string, permit: () => void, signal: AbortSignal): Promise<void>
}
