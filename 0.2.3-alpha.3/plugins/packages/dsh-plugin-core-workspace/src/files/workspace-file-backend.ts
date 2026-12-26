import type { AsyncLocalStorage } from 'node:async_hooks'
import { posix } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Context } from '@deepseek-ai/cordis'
import { FsError, type FileSystem, type FsInfo, type FsTarget } from '@deepseek-ai/dsh-fs'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { ExecutionScope } from '../execution/workspace-execution.js'
import { AccountFileSystem, AccountSubprocess } from '../execution/execution-adapter.js'
import { readWorkspaceFile } from './workspace-file-reader.js'
import type { WorkspaceSearchExecutable } from './workspace-file-search.js'
import { isAttachmentInputPath, isChatSessionPath, isPathInside } from '../workspace/workspace-path-policy.js'

const pollIntervalMs = 2_000

export interface WorkspaceFileRequest {
  readonly execution: ExecutionScope
  readonly workspaceRoot: string
  /** Optional narrower read boundary for an account-only conversation. */
  readonly fileRoot?: string
  /** Earlier outputs of this same Session can still occur in its history. */
  readonly ordinaryRoot?: (path: string) => string | undefined
  readonly signal: AbortSignal
  readonly inputs: ReadonlyMap<string, string>
  readonly resolveInput: (path: string) => Promise<string | undefined>
  readonly searchExecutable?: WorkspaceSearchExecutable
  check(): void
}

function requestOf(requests: AsyncLocalStorage<WorkspaceFileRequest>): WorkspaceFileRequest {
  const request = requests.getStore()
  if (request === undefined) {
    throw new RemoteError('remote-access/denied', 'Workspace files require an account request', {
      action: 'workspaceFiles', reason: 'account-required',
    })
  }
  request.check()
  return request
}

function checkPath(request: WorkspaceFileRequest, path: string): void {
  if ((isAttachmentInputPath(path) && request.inputs.get(path) !== path)
    || (!request.ordinaryRoot && isChatSessionPath(request.execution.home, path))) {
    throw new RemoteError('workspace-file/not-found', 'File is unavailable', { path })
  }
  const root = request.ordinaryRoot ? request.ordinaryRoot(path) : request.execution.home
  if (!root || !posix.isAbsolute(path) || path.includes('\0') || !isPathInside(root, path)) {
    throw new RemoteError('workspace-file/outside-workspace', 'Path is outside the account home directory', { path })
  }
}

/** WorkspaceFiles receives an isolated filesystem without changing Agent tool providers. */
export class WorkspaceBrowserFileSystem extends AccountFileSystem {
  protected override readonly readOnly = true

  constructor(ctx: Context, private readonly requests: AsyncLocalStorage<WorkspaceFileRequest>) {
    super(ctx, () => requestOf(requests).execution, () => 'read-only')
  }

  override async resolve(path: string, options?: Parameters<FileSystem['resolve']>[1]): Promise<FsTarget> {
    const request = requestOf(this.requests)
    const cwd = options?.cwd ?? request.workspaceRoot
    checkPath(request, cwd)
    const absolute = posix.resolve(cwd, path)
    let source = path
    if (isAttachmentInputPath(path) || isAttachmentInputPath(absolute)) {
      const file = posix.normalize(path) === path && !path.split('/').includes('..') && await request.resolveInput(absolute)
      if (!file) throw new RemoteError('workspace-file/not-found', 'File is unavailable', { path })
      source = file
    }
    checkPath(request, posix.resolve(cwd, source))
    const target = await super.resolve(source, { cwd, signal: options?.signal ?? request.signal })
    const physical = this.processPath(target)
    if (physical !== posix.resolve(cwd, source) && (isAttachmentInputPath(absolute) || isAttachmentInputPath(physical))) {
      throw new RemoteError('workspace-file/not-found', 'File is unavailable', { path })
    }
    checkPath(request, physical)
    return target
  }

  override async lstat(path: string, options?: Parameters<FileSystem['lstat']>[1], signal?: AbortSignal) {
    const request = requestOf(this.requests)
    const cwd = options?.cwd ?? request.workspaceRoot
    await this.resolve(path, { cwd, signal })
    return super.lstat(request.inputs.get(posix.resolve(cwd, path)) ?? path, { cwd }, signal ?? request.signal)
  }

  override async stat(target: FsTarget, signal?: AbortSignal) {
    await this.recheckTarget(target, signal)
    return super.stat(target, signal)
  }

  override async streamText(target: FsTarget, signal?: AbortSignal): Promise<AsyncIterable<string>> {
    const request = requestOf(this.requests)
    const before = await this.requireFile(target, signal)
    const chunks = readWorkspaceFile(request, this.processPath(target), undefined, signal)
    const unchanged = () => this.assertUnchanged(target, before, signal)
    return (async function* () {
      const decoder = new TextDecoder('utf-8', { fatal: true })
      const decode = (bytes?: Buffer) => {
        try { return decoder.decode(bytes, { stream: bytes !== undefined }) }
        catch { throw new FsError('Workspace file is not UTF-8 text', 'FS_NOT_TEXT') }
      }
      try {
        for await (const bytes of chunks) {
          const text = decode(bytes)
          if (text.length !== 0) yield text
        }
        const ending = decode()
        if (ending.length !== 0) yield ending
      } finally {
        if (!request.signal.aborted && !signal?.aborted) await unchanged()
      }
    })()
  }

  override async listDir(target: FsTarget, signal?: AbortSignal) {
    await this.recheckTarget(target, signal)
    const entries = await super.listDir(target, signal)
    await this.recheckTarget(target, signal)
    const request = requestOf(this.requests)
    const directory = this.processPath(target)
    return entries.filter(entry => {
      const physical = this.processPath(entry.target)
      return (request.ordinaryRoot !== undefined || !isChatSessionPath(request.execution.home, physical))
        && !isAttachmentInputPath(posix.join(directory, entry.name))
        && !isAttachmentInputPath(physical) && isPathInside(request.fileRoot ?? request.execution.home, physical)
    })
  }

  override async readBytes(target: FsTarget, signal: AbortSignal | undefined, maxBytes: number): Promise<Uint8Array> {
    const info = await this.requireFile(target, signal)
    if (info.size === undefined || info.size > maxBytes) {
      throw new FsError('Workspace file exceeds the requested byte limit', 'FS_TOO_LARGE')
    }
    return this.readFileWindow(target, info, 0, info.size, signal)
  }

  override async readByteRange(target: FsTarget, range: { offset: number; length: number }, signal?: AbortSignal) {
    const info = await this.requireFile(target, signal)
    if (info.size === undefined) throw new FsError('Workspace file size is unavailable', 'FS_IO_ERROR')
    const length = Math.min(range.length, Math.max(0, info.size - range.offset))
    return this.readFileWindow(target, info, range.offset, length, signal)
  }

  override async watch(target: FsTarget, changed: (error?: Error) => void, caller: AbortSignal) {
    const request = requestOf(this.requests)
    const stop = new AbortController()
    const signal = AbortSignal.any([request.signal, caller, stop.signal])
    let version = (await this.stat(target, signal))?.version
    const poll = async (): Promise<void> => {
      try {
        while (!signal.aborted) {
          await sleep(pollIntervalMs, undefined, { signal, ref: false })
          const next = (await this.stat(target, signal))?.version
          if (next === version) continue
          version = next
          changed()
        }
      } catch (error) {
        if (!signal.aborted) changed(error instanceof Error ? error : new Error('Workspace watch failed'))
      }
    }
    const polling = poll()
    return async () => {
      stop.abort()
      await polling
    }
  }

  private async recheckTarget(target: FsTarget, signal?: AbortSignal): Promise<void> {
    const request = requestOf(this.requests)
    const path = this.processPath(target)
    checkPath(request, path)
    const verified = await this.resolve(path, { signal })
    if (this.processPath(verified) !== path) {
      throw new RemoteError('workspace-file/not-found', 'Workspace file changed', { path })
    }
    request.check()
  }

  private async requireFile(target: FsTarget, signal?: AbortSignal): Promise<FsInfo> {
    const info = await this.stat(target, signal)
    if (info === undefined) throw new FsError('Workspace file is unavailable', 'FS_NOT_FOUND')
    if (info.type !== 'file') throw new FsError('Workspace path is not a regular file', 'FS_NOT_REGULAR_FILE')
    return info
  }

  private async readFileWindow(target: FsTarget, expected: FsInfo, offset: number, length: number, signal?: AbortSignal) {
    const request = requestOf(this.requests)
    const data = new Uint8Array(length)
    let done = 0
    for await (const part of readWorkspaceFile(request, this.processPath(target), { offset, length }, signal)) {
      data.set(part, done)
      done += part.length
    }
    await this.assertUnchanged(target, expected, signal)
    return data
  }

  private async assertUnchanged(target: FsTarget, expected: FsInfo, signal?: AbortSignal): Promise<void> {
    const current = await this.requireFile(target, signal)
    if (current.version !== expected.version || current.size !== expected.size) {
      throw new FsError('Workspace file changed during the read', 'FS_IO_ERROR')
    }
  }
}

export class WorkspaceSearchSubprocess extends AccountSubprocess {
  constructor(ctx: Context, private readonly requests: AsyncLocalStorage<WorkspaceFileRequest>) {
    super(ctx, () => requestOf(requests).execution)
  }

  override spawn(spec: Parameters<SubprocessRuntime['spawn']>[0]) {
    const request = requestOf(this.requests)
    const [executable, noConfig] = spec.argv
    const approved = request.searchExecutable
    if (approved === undefined || executable !== approved.packaged || noConfig !== '--no-config' || spec.cwd !== request.workspaceRoot) {
      throw new RemoteError('workspace-file/search-failed', 'Workspace file search could not be started', {})
    }
    return super.spawn(request.execution.operations.search(approved, spec))
  }
}
