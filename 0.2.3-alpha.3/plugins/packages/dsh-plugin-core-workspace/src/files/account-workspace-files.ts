/** Bind the official WorkspaceFiles API to the authorized Session's Debian account. */
import { AsyncLocalStorage } from 'node:async_hooks'
import { posix } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import {
  WorkspaceFiles, type Config as WorkspaceFilesConfig, type WorkspaceByteReadOptions,
  type WorkspaceFileRange, type WorkspaceFileScope, type WorkspaceFileSearchRequest, type WorkspaceFileStat, type WorkspaceFileWatchFrame,
} from '@deepseek-ai/dsh-api-workspace-files'
import { TYPERT } from '@deepseek-ai/dsh-api-workspace-files/typert'
import { RemoteError, remoteErrorOf, type PeerScope, type RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol'
import type { TypertContribution } from '@deepseek-ai/dsh-typert-registry'
import { resolveRgPath } from '@deepseek-ai/dsh-util-ripgrep'
import { centralSessionDirectoryKey, type CentralSessionDirectory } from '../session/central-session-state.js'
import { resolveAttachmentLink } from '../attachments/attachment-path.js'
import { ordinaryService } from '../session/ordinary-session.js'
import { providerForScope } from '../execution/execution-adapter.js'
import { WorkspaceBrowserFileSystem, WorkspaceSearchSubprocess, type WorkspaceFileRequest } from './workspace-file-backend.js'
import type { WorkspaceSearchExecutable } from './workspace-file-search.js'
import { isAttachmentInputPath, isChatSessionPath, isPathInside } from '../workspace/workspace-path-policy.js'
import { executionFor, openAccountScope, workspaceExecutionKey, type WorkspaceExecution } from '../execution/workspace-execution.js'

const officialPackage = '@deepseek-ai/dsh-api-workspace-files'
const maxWatchesPerAccount = 32
const maxWatches = 192
export const workspaceFileAvailability = 'platform.workspaceFileAvailability'
export const officePreviewFileSourceKey = 'enterpriseOfficePreviewFileSource'

type FileExecution = Pick<WorkspaceExecution, 'openScope'>
type AccountIdentity = { identityOf(peer: PeerScope): { readonly user: { readonly id: string } } | undefined }

export class OfficePreviewFileError extends Error {
  constructor(readonly code: 'input-too-large' | 'source-changed', options?: ErrorOptions) {
    super('Could not read the authorized Office source', options)
  }
}

export interface OfficePreviewFileSource {
  prepare(peer: PeerScope, scope: WorkspaceFileScope, path: string, signal: AbortSignal): Promise<{
    readonly key: string
    readonly file: WorkspaceFileStat
    check(signal: AbortSignal): Promise<void>
    read(signal: AbortSignal, maxBytes: number): Promise<{ bytes: Uint8Array; version: string }>
  }>
}

const changedFile = new Set(['workspace-file/not-found', 'workspace-file/not-regular-file', 'workspace-file/outside-workspace'])

function deny(reason: string): never {
  throw new RemoteError('remote-access/denied', 'Workspace files are unavailable for this session', {
    action: 'workspaceFiles', reason,
  })
}

function sessionAbsolutePath(workspaceRoot: string, path: string): string {
  return path === '' || posix.isAbsolute(path) ? path : workspaceRoot + '/' + path
}

class AccountWorkspaceFiles extends WorkspaceFiles {
  private readonly lifetime = new AbortController()
  private readonly watches = new Map<string, number>()
  private readonly searchMaxEntries: number
  private watchCount = 0

  constructor(
    private readonly owner: Context,
    private readonly directory: Pick<CentralSessionDirectory, 'record'>,
    private readonly execution: FileExecution,
    private readonly requests: AsyncLocalStorage<WorkspaceFileRequest>,
    config: WorkspaceFilesConfig,
  ) {
    super(owner, config)
    this.searchMaxEntries = config.search.maxEntries
    owner.effect(() => () => this.lifetime.abort(), 'account workspace files')
  }

  override read(scope: WorkspaceFileScope, path: string, range: WorkspaceFileRange, signal: AbortSignal) {
    return this.runRequest(scope, signal, cancellation => super.read(scope, path, range, cancellation))
  }

  override readBytes(scope: WorkspaceFileScope, path: string, options: WorkspaceByteReadOptions, signal: AbortSignal) {
    return this.runRequest(scope, signal, cancellation => super.readBytes(scope, path, options, cancellation))
  }

  override stat(scope: WorkspaceFileScope, path: string, signal: AbortSignal) {
    return this.runRequest(scope, signal, cancellation => super.stat(scope, path, cancellation))
  }

  override list(scope: WorkspaceFileScope, path: string, signal: AbortSignal) {
    return this.runRequest(scope, signal, async (cancellation, { execution, fileRoot }) => {
      if (fileRoot !== undefined) return super.list(scope, path, cancellation)
      // The official directory API also checks containment. Use the verified
      // home for that check and keep its result relative to the session cwd.
      const listing = await super.list({ ...scope, workspaceRoot: execution.home },
        sessionAbsolutePath(scope.workspaceRoot, path), cancellation)
      return { ...listing, path: posix.relative(scope.workspaceRoot, posix.join(execution.home, listing.path)) }
    })
  }

  override search(scope: WorkspaceFileScope, query: WorkspaceFileSearchRequest, signal: AbortSignal) {
    return this.runRequest(scope, signal, async (cancellation, { execution, ordinaryRoot }) => {
      // Gateway rebinds this.ctx to the requester. The optional subprocess
      // lookup must run on the owner view to see the private provider.
      const service = this.owner.get('workspaceFiles') as WorkspaceFiles
      const result = await WorkspaceFiles.prototype.search.call(service, scope, query, cancellation)
      return { ...result, matches: result.matches.filter(match => !isAttachmentInputPath(match.path)
        && (ordinaryRoot || !isChatSessionPath(execution.home, posix.resolve(scope.workspaceRoot, match.path)))) }
    }, query)
  }

  override changes(scope: WorkspaceFileScope, path: string, signal: AbortSignal): AsyncIterable<WorkspaceFileWatchFrame> {
    return this.watch(this.ctx.invocation, scope, path, signal)
  }

  readonly prepareOfficeFile: OfficePreviewFileSource['prepare'] = async (peer, scope, path, signal) => {
    const access = this.authorize(peer, scope)
    const checkAccess = () => {
      this.lifetime.signal.throwIfAborted()
      const current = this.authorize(peer, scope)
      if (current.accountId !== access.accountId || current.workspaceId !== access.workspaceId) deny('session-workspace-changed')
    }
    const file = await this.withAccountFileRequest(peer, scope, signal, authorized => super.stat(scope, path, authorized))
    checkAccess()
    const unchanged = async (cancellation: AbortSignal) => {
      checkAccess()
      const current = await super.stat(scope, path, cancellation).catch((cause: unknown) => {
        if (changedFile.has(remoteErrorOf(cause)?.code ?? '')) throw new OfficePreviewFileError('source-changed', { cause })
        throw cause
      })
      if (current.absolutePath !== file.absolutePath || current.version !== file.version || current.bytes !== file.bytes) {
        throw new OfficePreviewFileError('source-changed')
      }
    }
    return {
      key: JSON.stringify([peer.id, access.accountId, scope.sessionId, file.absolutePath]),
      file,
      check: cancellation => this.withAccountFileRequest(peer, scope, cancellation, unchanged),
      read: (upstream, maxBytes) => this.withAccountFileRequest(peer, scope, upstream, async authorized => {
        await unchanged(authorized)
        try {
          const fs = this.owner.fs
          const target = await fs.resolve(file.absolutePath, { cwd: scope.workspaceRoot, signal: authorized })
          if (fs.processPath(target) !== file.absolutePath) throw new OfficePreviewFileError('source-changed')
          const bytes = await fs.readBytes(target, authorized, maxBytes)
          await unchanged(authorized)
          return { bytes, version: file.version }
        } catch (cause) {
          if (changedFile.has(remoteErrorOf(cause)?.code ?? '')) throw new OfficePreviewFileError('source-changed', { cause })
          if (typeof cause === 'object' && cause !== null && 'code' in cause && cause.code === 'FS_TOO_LARGE') {
            await unchanged(authorized)
            throw new OfficePreviewFileError('input-too-large', { cause })
          }
          throw cause
        }
      }),
    }
  }

  private async runRequest<T>(
    scope: WorkspaceFileScope, signal: AbortSignal, operation: (cancellation: AbortSignal, request: WorkspaceFileRequest) => Promise<T>,
    search?: WorkspaceFileSearchRequest,
  ): Promise<T> {
    const invocation = this.ctx.invocation
    const cancellation = invocation === undefined ? signal : AbortSignal.any([signal, invocation.signal])
    return this.withAccountFileRequest(invocation?.peer, scope, cancellation, operation, search)
  }

  private async withAccountFileRequest<T>(
    peer: PeerScope | undefined, scope: WorkspaceFileScope, signal: AbortSignal,
    operation: (cancellation: AbortSignal, request: WorkspaceFileRequest) => Promise<T>, search?: WorkspaceFileSearchRequest,
  ): Promise<T> {
    const request = await this.openRequest(peer, scope, signal, search)
    try {
      const result = await this.requests.run(request, () => operation(request.signal, request))
      request.check()
      return result
    } finally {
      await request.execution.dispose()
    }
  }

  private async *watch(
    invocation: RemoteInvocation | undefined, scope: WorkspaceFileScope, path: string, signal: AbortSignal,
  ): AsyncIterable<WorkspaceFileWatchFrame> {
    const { accountId } = this.authorize(invocation?.peer, scope)
    const active = this.watches.get(accountId) ?? 0
    if (active >= maxWatchesPerAccount || this.watchCount >= maxWatches) {
      throw new RemoteError('workspace-file/watch-unsupported', 'Too many workspace file watches', { path })
    }
    const lifetime = new AbortController()
    this.watches.set(accountId, active + 1)
    this.watchCount += 1
    try {
      const cancellation = AbortSignal.any([signal, lifetime.signal, invocation?.signal ?? signal])
      const request = await this.openRequest(invocation?.peer, scope, cancellation)
      try {
        const iterator = this.requests.run(request, () => super.changes(
          { ...scope, workspaceRoot: request.execution.home },
          sessionAbsolutePath(scope.workspaceRoot, path || '.'), request.signal,
        )[Symbol.asyncIterator]())
        try {
          while (true) {
            request.check()
            const next = await this.requests.run(request, () => iterator.next())
            if (next.done === true) return
            request.check()
            yield next.value
          }
        } finally {
          lifetime.abort()
          await this.requests.run(request, () => iterator.return?.())
        }
      } finally {
        await request.execution.dispose()
      }
    } finally {
      this.watchCount -= 1
      const remaining = (this.watches.get(accountId) ?? 1) - 1
      if (remaining === 0) this.watches.delete(accountId)
      else this.watches.set(accountId, remaining)
    }
  }

  private authorize(peer: PeerScope | undefined, scope: WorkspaceFileScope) {
    if (peer === undefined || peer.signal.aborted) deny('account-required')
    const principal = peer.principal as { readonly kind: string; readonly accountId?: string }
    if (principal.kind !== 'dshAccount' || principal.accountId === undefined) deny('account-required')
    const authority = this.owner.get('userAuth') as AccountIdentity | undefined
    const accountId = authority?.identityOf(peer)?.user.id
    if (accountId !== principal.accountId) deny('account-required')
    const row = this.directory.record(accountId, scope.sessionId)
    if (!row) deny('session-workspace-mismatch')
    const ordinary = row.kind === 'ordinary'
    if (row.cwd !== scope.workspaceRoot && !(ordinary
      && ordinaryService(this.owner)?.accepts(accountId, scope.sessionId, scope.workspaceRoot))) deny('session-workspace-mismatch')
    return { accountId, root: scope.workspaceRoot, cwd: row.cwd, workspaceId: row.workspaceId, ordinary, peer }
  }

  private async openRequest(
    peer: PeerScope | undefined, scope: WorkspaceFileScope, incoming: AbortSignal,
    search?: WorkspaceFileSearchRequest,
  ): Promise<WorkspaceFileRequest> {
    const access = this.authorize(peer, scope)
    const { accountId, root, workspaceId } = access
    let signal = AbortSignal.any([this.lifetime.signal, incoming, access.peer.signal])
    const check = () => {
      signal.throwIfAborted()
      const current = this.authorize(access.peer, scope)
      if (current.accountId !== accountId || current.workspaceId !== workspaceId || current.cwd !== access.cwd) deny('session-workspace-changed')
    }
    check()
    const execution = await openAccountScope(this.execution, accountId, signal)
    try {
      if (execution.connectionSignal !== undefined) signal = AbortSignal.any([signal, execution.connectionSignal])
      signal.throwIfAborted()
      if (!posix.isAbsolute(root) || posix.normalize(root) !== root || !isPathInside(execution.home, root)
        || isAttachmentInputPath(root)) deny('workspace-directory-unavailable')
      const fs = providerForScope(execution, 'fs')
      const resolved = await fs.resolve(root, { signal })
      if (fs.processPath(resolved) !== root || (await fs.stat(resolved, signal))?.type !== 'directory') {
        deny('workspace-directory-unavailable')
      }
      check()
      const searchExecutable = search === undefined ? undefined : await this.searchExecutable(execution, search, signal)
      check()
      const ordinaryRoot = access.ordinary ? (path: string) => {
        if (posix.normalize(path) !== path || path.split('/').includes('..')) return
        if (isPathInside(root, path)) return root
        const base = execution.home + '/.tmp/'
        if (!path.startsWith(base)) return
        const [day, id] = path.slice(base.length).split('/')
        if (id !== scope.sessionId) return
        const directory = base + day + '/' + id
        if (ordinaryService(this.owner)?.accepts(accountId, id, directory)) return directory
      } : undefined
      // Only resolve direct attachment links. No directory, search or sibling Session grants.
      const inputs = new Map<string, string>()
      const resolveInput = async (path: string) => {
        if (inputs.has(path)) return inputs.get(path)
        const base = ordinaryRoot ? ordinaryRoot(path) : access.cwd
        if (!base || search || !isPathInside(execution.home, access.cwd)) return
        const stored = await this.owner.sessionPersistence.stat(scope.sessionId, { signal })
        check()
        const header = stored?.header
        if (!header || header.id !== scope.sessionId || header.origin !== undefined || header.cwd !== access.cwd
          || !Number.isSafeInteger(header.createdAt) || header.createdAt < 0) return
        if (access.ordinary && !ordinaryService(this.owner)?.accepts(accountId, scope.sessionId, access.cwd)) return
        const file = resolveAttachmentLink(path, base, scope.sessionId, header.createdAt, access.ordinary ? access.cwd : undefined)
        if (file) inputs.set(path, file)
        return file
      }
      return { execution, workspaceRoot: root, fileRoot: access.ordinary ? root : undefined, ordinaryRoot, signal, searchExecutable,
        check, resolveInput, inputs }
    } catch (error) {
      await execution.dispose()
      throw error
    }
  }

  private async searchExecutable(
    execution: WorkspaceFileRequest['execution'], inputs: WorkspaceFileSearchRequest, signal: AbortSignal,
  ): Promise<WorkspaceSearchExecutable> {
    try {
      const subprocess = providerForScope(execution, 'subprocess')
      const packaged = await resolveRgPath()
      const resolve = async (command: string) => {
        const remote = await subprocess.resolveExecutable(command, undefined, signal)
        if (!posix.isAbsolute(remote)) throw new Error('The Debian executable path is not absolute')
        return remote
      }
      try {
        return { kind: 'ripgrep', packaged, remote: await resolve('rg') }
      } catch (error) {
        if (typeof error !== 'object' || error === null || !('code' in error)
          || error.code !== 'SUBPROCESS_EXECUTABLE_NOT_FOUND') throw error
      }
      return { kind: 'directory-scan', packaged, inputs, maxEntries: this.searchMaxEntries }
    } catch (cause) {
      signal.throwIfAborted()
      throw new RemoteError('workspace-file/search-failed', 'Workspace search could not be started in the execution environment', {}, { cause })
    }
  }
}

export const name = 'enterprise-workspace-files'
export const Config: typeof WorkspaceFiles.Config = WorkspaceFiles.Config
export const inject = ['sessions', 'sessionPersistence', 'sandboxPolicy', 'typert', 'userAuth', centralSessionDirectoryKey, workspaceExecutionKey]

export async function apply(ctx: Context, config: WorkspaceFilesConfig): Promise<void> {
  if (ctx.get('workspaceFiles') !== undefined) {
    throw new Error('Isolate the stock WorkspaceFiles before mounting account workspace files')
  }
  const directory = ctx.get(centralSessionDirectoryKey) as CentralSessionDirectory
  const execution = executionFor(ctx)
  if (!execution) throw new Error('Account workspace execution is unavailable')
  const requests = new AsyncLocalStorage<WorkspaceFileRequest>()
  const scope = ctx.isolate('fs').isolate('subprocess')
  const fiber = scope.plugin(active => {
    new WorkspaceBrowserFileSystem(active, requests)
    new WorkspaceSearchSubprocess(active, requests)
    if (active.typert.getPackage(officialPackage, 'host') === undefined) active.typert.register(TYPERT as TypertContribution)
    const service = new AccountWorkspaceFiles(active, directory, execution, requests, config)
    const fileSource: OfficePreviewFileSource = Object.freeze({ prepare: service.prepareOfficeFile })
    active.effect(() => active.provide(officePreviewFileSourceKey, fileSource))
  })
  try {
    await fiber.await()
    ctx.effect(() => ctx.provide(workspaceFileAvailability, Object.freeze({ available: true })))
  } catch (error) {
    await fiber.dispose()
    throw error
  }
}
