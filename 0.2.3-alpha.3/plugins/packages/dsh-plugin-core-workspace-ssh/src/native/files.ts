import { createHash } from 'node:crypto'
import { posix } from 'node:path'
import { pathToFileURL } from 'node:url'
import { FileSystem, FsError, FsTargetKey, type FsEditRequest, type FsErrorCode, type FsInfo, type FsMoveOutcome,
  type FsPathInfo, type FsTarget, type FsVersion, type FsWriteBytesOutcome, type FsWriteIntent } from '@deepseek-ai/dsh-fs'
import { applyHunks, type PatchHunk } from '@deepseek-ai/dsh-fs-patch'
import type { SandboxExecutionPolicy } from '@deepseek-ai/dsh-sandbox'
import { connection, CommandFailure } from './connection.js'
import { confinedCommand } from './sandbox.js'
import { python, listing, metadata, read, publish, ensureRoot } from '../commands/file-commands.js'

const errors: Record<number, FsErrorCode> = {
  70: 'FS_NOT_FOUND', 71: 'FS_NOT_DIRECTORY', 72: 'FS_PERMISSION_DENIED', 73: 'FS_STALE_VERSION',
  74: 'FS_TOO_LARGE', 75: 'FS_NOT_REGULAR_FILE', 76: 'FS_ALREADY_EXISTS', 77: 'FS_ABORTED',
}
const textLimit = 16 * 1024 * 1024
type Expected = { version: FsVersion }
type Options = { cwd?: string; signal?: AbortSignal }
type Published = FsWriteBytesOutcome & { sourceFailure?: string }
const replace = (version: FsVersion): FsWriteIntent => ({ kind: 'replaceIfVersion', version })

function patched(before: string, hunks: readonly PatchHunk[]) {
  const result = applyHunks(before, hunks)
  if (!result.ok) throw new FsError('Patch context did not match', 'FS_PATCH_MISMATCH')
  return result.after
}

function decode(data: Buffer, decoder = new TextDecoder('utf8', { fatal: true }), stream = false) {
  if (data.includes(0)) throw new FsError('Binary file', 'FS_NOT_TEXT')
  try { return decoder.decode(data, { stream }) }
  catch { throw new FsError('Invalid UTF-8 text', 'FS_NOT_TEXT') }
}

export class NativeFiles extends FileSystem {
  static inject = ['ssh', 'sandboxPolicy']
  private readonly ssh = connection(this.ctx)

  override get sandboxMode() { return this.ctx.get('sandboxPolicy')!.defaultMode }
  private readonly issued = new WeakSet<FsTarget>()

  private target(path: string) {
    const target = Object.freeze({ targetKey: FsTargetKey(path), displayPath: path })
    this.issued.add(target)
    return target
  }

  private async invoke(argv: string[], signal?: AbortSignal, input?: Uint8Array, max?: number) {
    try { return await this.ssh.capture(argv, signal, input, max) }
    catch (error) {
      const code = error instanceof CommandFailure ? errors[error.code ?? -1] : undefined
      const reason = signal?.aborted ? 'FS_ABORTED' : code ?? 'FS_IO_ERROR'
      throw new FsError(error instanceof Error && error.message ? error.message : reason, reason, { cause: error })
    }
  }

  private absolute(path: string, cwd = this.ssh.workspace) {
    if (!posix.isAbsolute(cwd) || path.includes('\0')) throw new FsError('Invalid SSH path', 'FS_IO_ERROR')
    return posix.resolve(cwd, path)
  }

  async resolve(path: string, options?: Options) {
    const absolute = this.absolute(path, options?.cwd)
    try {
      const existing = await this.ssh.realpath(absolute, options?.signal)
      if (existing) return this.target(existing)
    } catch (cause) {
      const denied = cause instanceof Error && 'code' in cause && cause.code === 3
      throw new FsError('SFTP path resolution failed', options?.signal?.aborted ? 'FS_ABORTED'
        : denied ? 'FS_PERMISSION_DENIED' : 'FS_IO_ERROR', { cause })
    }
    const result = await this.invoke(['/usr/bin/realpath', '-m', '-z', '--', absolute], options?.signal)
    if (!result.length || result.at(-1) !== 0 || result[0] !== 47) throw new FsError('Invalid SSH realpath', 'FS_IO_ERROR')
    return this.target(result.subarray(0, -1).toString())
  }
  processPath(target: FsTarget) {
    if (!this.issued.has(target)) throw new FsError('Target belongs to another SSH scope', 'FS_PERMISSION_DENIED')
    return String(target.targetKey)
  }
  fileUrl(target: FsTarget) { return pathToFileURL(this.processPath(target), { windows: false }).href }
  contains(parent: FsTarget, child: FsTarget) {
    const relative = posix.relative(this.processPath(parent), this.processPath(child))
    return relative !== '..' && !relative.startsWith('../')
  }
  async lstat(path: string, options?: Options, signal?: AbortSignal): Promise<FsPathInfo | undefined> {
    return JSON.parse((await this.invoke([...python, metadata, this.absolute(path, options?.cwd)], signal)).toString()) ?? undefined
  }
  async stat(target: FsTarget, signal?: AbortSignal): Promise<FsInfo | undefined> {
    const info = await this.lstat(this.processPath(target), undefined, signal)
    if (info?.type === 'symlink') throw new FsError('Target changed', 'FS_STALE_VERSION')
    return info as FsInfo | undefined
  }
  async listDir(target: FsTarget, signal?: AbortSignal) {
    const rows: (FsInfo & { name: string; path: string })[] = JSON.parse(
      (await this.invoke([...python, listing, this.processPath(target)], signal)).toString())
    return rows.map(({ path, ...item }) => ({ ...item, target: this.target(path) }))
  }
  private bytes(target: FsTarget, signal: AbortSignal | undefined, offset: number, length: number, whole: boolean) {
    if (![offset, length].every(n => Number.isSafeInteger(n) && n >= 0)) throw new FsError('Invalid byte range', 'FS_IO_ERROR')
    return this.invoke([...python, read, this.processPath(target), String(offset), String(length), whole ? 'whole' : 'range'],
      signal, undefined, length)
  }
  readBytes(target: FsTarget, signal: AbortSignal | undefined, maxBytes: number) { return this.bytes(target, signal, 0, maxBytes, true) }
  readByteRange(target: FsTarget, { offset, length }: { offset: number; length: number }, signal?: AbortSignal) {
    return this.bytes(target, signal, offset, length, false)
  }
  async readText(target: FsTarget, signal?: AbortSignal) {
    return decode(await this.readBytes(target, signal, textLimit)).replaceAll('\r\n', '\n')
  }
  async streamText(target: FsTarget, signal?: AbortSignal) {
    const files = this, length = 256 * 1024
    return (async function* () {
      const decoder = new TextDecoder('utf8', { fatal: true })
      for (let offset = 0; ; offset += length) {
        const part = await files.readByteRange(target, { offset, length }, signal)
        yield decode(part, decoder, part.length === length)
        if (part.length !== length) return
      }
    })()
  }

  private async commit(target: FsTarget, data: Uint8Array | undefined, expected?: FsWriteIntent, signal?: AbortSignal,
    policy: SandboxExecutionPolicy = { mode: this.sandboxMode, workspaceRoot: this.ssh.workspace }, source?: { target: FsTarget; version: FsVersion }): Promise<Published> {
    const path = this.processPath(target), src = source ? this.processPath(source.target) : ''
    const guard = !expected ? 'any' : expected.kind === 'createIfAbsent' ? 'absent' : expected.version
    const command = [...python, publish, path, guard, data ? String(data.length) : 'delete', src, source?.version ?? '',
      data ? createHash('sha256').update(data).digest('hex') : '']
    if (policy.mode !== 'danger-full-access') {
      const roots = [policy.workspaceRoot, ...policy.additionalWritableRoots ?? [], '/tmp']
      if (policy.mode !== 'workspace-write' || [path, src].some(p => p && !roots.some(root => p.startsWith(root + '/')))) {
        throw new FsError('Path is outside the writable workspace', 'FS_SANDBOX_DENIED')
      }
      // Plugins may own a new, not-yet-created storage root (e.g. a private
      // document directory). Only create that exact root under its existing,
      // pinned parent. Never widen the sandbox to the parent directory.
      const fenced = confinedCommand(command, { ...policy, mode: policy.mode })
      if (data && path.startsWith(policy.workspaceRoot + '/')) {
        await this.invoke([...python, ensureRoot, policy.workspaceRoot], signal)
      }
      return JSON.parse((await this.invoke(fenced, signal, data)).toString())
    }
    return JSON.parse((await this.invoke(command, signal, data)).toString())
  }
  private async basis(target: FsTarget, expected: Expected | undefined, signal?: AbortSignal) {
    const found = await this.stat(target, signal)
    if (!found) throw new FsError('Missing source file', 'FS_NOT_FOUND')
    if (expected && expected.version !== found.version) throw new FsError('File has changed', 'FS_STALE_VERSION')
    return { before: await this.readText(target, signal), version: found.version }
  }
  private async previous(target: FsTarget, signal?: AbortSignal) {
    try { return await this.readText(target, signal) }
    catch (error) {
      if (error instanceof FsError && ['FS_NOT_FOUND', 'FS_TOO_LARGE', 'FS_NOT_TEXT'].includes(error.code)) return null
      throw error
    }
  }
  override async writeBytes(target: FsTarget, data: Uint8Array, expected?: FsWriteIntent, signal?: AbortSignal, policy?: SandboxExecutionPolicy) {
    return this.commit(target, data, expected, signal, policy)
  }
  async writeText(target: FsTarget, after: string, expected?: FsWriteIntent, signal?: AbortSignal, policy?: SandboxExecutionPolicy) {
    const before = expected?.kind === 'createIfAbsent' ? null : await this.previous(target, signal)
    const result = await this.commit(target, Buffer.from(after), expected, signal, policy)
    return { ...result, before, after }
  }
  async editText(target: FsTarget, edit: FsEditRequest, expected?: Expected, signal?: AbortSignal, policy?: SandboxExecutionPolicy) {
    const { before, version } = await this.basis(target, expected, signal)
    const { oldString, newString, replaceAll } = edit
    if (!oldString || !before.includes(oldString)) throw new FsError('No matching text', 'FS_EDIT_NOT_FOUND')
    if (!replaceAll && before.indexOf(oldString) !== before.lastIndexOf(oldString)) throw new FsError('Multiple matches', 'FS_AMBIGUOUS_EDIT')
    const after = before.split(oldString).join(newString)
    return { before, after, ...await this.commit(target, Buffer.from(after), replace(version), signal, policy) }
  }
  async patchText(target: FsTarget, hunks: readonly PatchHunk[], expected?: Expected, signal?: AbortSignal, policy?: SandboxExecutionPolicy) {
    const { before, version } = await this.basis(target, expected, signal)
    const after = patched(before, hunks)
    return { before, after, ...await this.commit(target, Buffer.from(after), replace(version), signal, policy) }
  }
  async deleteFile(target: FsTarget, expected?: Expected, signal?: AbortSignal, policy?: SandboxExecutionPolicy) {
    const before = await this.previous(target, signal)
    await this.commit(target, undefined, expected && replace(expected.version), signal, policy)
    return { before }
  }
  async moveFile(source: FsTarget, destination: FsTarget, options: Parameters<FileSystem['moveFile']>[2],
    signal?: AbortSignal, policy?: SandboxExecutionPolicy): Promise<FsMoveOutcome> {
    if (this.processPath(source) === this.processPath(destination)) throw new FsError('Identical paths', 'FS_SAME_TARGET')
    const { before: sourceBefore, version } = await this.basis(source, options.expectedSource, signal)
    const after = options.hunks ? patched(sourceBefore, options.hunks) : sourceBefore
    const before = await this.previous(destination, signal)
    const { sourceFailure, ...written } = await this.commit(destination, Buffer.from(after), options.expectedDestination,
      signal, policy, { target: source, version })
    const result = { sourceBefore, destination: { ...written, before, after } }
    return sourceFailure ? { ...result, sourceDeleted: false, sourceFailure: { code: 'FS_IO_ERROR', message: sourceFailure } }
      : { ...result, sourceDeleted: true }
  }
}
