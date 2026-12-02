import { createHash } from 'node:crypto'
import { posix } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { FileSystem, FsError, FsTargetKey, FsVersion } from '@deepseek-ai/dsh-fs'
import type { FsTarget, FsInfo, FsDirEntry, FsWriteIntent, FsWriteOutcome, FsEditRequest, FsEditOutcome, FsDeleteOutcome, FsMoveOutcome } from '@deepseek-ai/dsh-fs'
import { applyHunks } from '@deepseek-ai/dsh-fs-patch'
import type { PatchHunk } from '@deepseek-ai/dsh-fs-patch'
import { StoreError, validateKey, validateRange, validateMaxBytes } from './store.js'
import type { BinaryFileStore, FileContent, FileMetadata, PutCondition } from './store.js'

const lf = (text: string) => text.replaceAll('\r\n', '\n')
function decode(bytes: Uint8Array): string {
  if (bytes.includes(0)) throw new FsError('File is binary.', 'FS_NOT_TEXT')
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
  catch { throw new FsError('File is not valid UTF-8.', 'FS_NOT_TEXT') }
}
function restore(text: string, original: string): string {
  const sample = original.slice(0, 4096)
  const crlf = sample.split('\r\n').length - 1
  return crlf > sample.split('\n').length - 1 - crlf ? lf(text).replaceAll('\n', '\r\n') : text
}
function errorFrom(error: unknown, signal?: AbortSignal): FsError {
  if (error instanceof FsError) return error
  if (signal?.aborted) return new FsError('File operation was aborted.', 'FS_ABORTED')
  if (error instanceof StoreError) {
    const code = { NOT_FOUND: 'FS_NOT_FOUND', CONFLICT: 'FS_STALE_VERSION', TOO_LARGE: 'FS_TOO_LARGE', INVALID_KEY: 'FS_SANDBOX_DENIED', LEGACY_LAYOUT: 'FS_IO_ERROR', IO_ERROR: 'FS_IO_ERROR' } as const
    return new FsError(error.message, code[error.code])
  }
  return new FsError('Remote file operation failed.', 'FS_IO_ERROR', { cause: error })
}

/** Optional virtual-file adapter. It deliberately cannot supply OS execution paths. */
export class ObjectFileSystem extends FileSystem {
  private readonly origin: string
  private readonly maxTextBytes: number
  constructor(ctx: Context, readonly store: BinaryFileStore, options: { scheme: string; namespace: string; maxTextBytes?: number }) {
    super(ctx)
    if (!/^[a-z][a-z0-9+.-]*$/.test(options.scheme) || !/^[a-zA-Z0-9_-]+$/.test(options.namespace)) throw new Error('Invalid virtual filesystem identity.')
    this.origin = `${options.scheme}://${options.namespace}`
    this.maxTextBytes = options.maxTextBytes ?? 10 * 1024 * 1024
    validateMaxBytes(this.maxTextBytes)
  }
  private async attempt<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    try { signal?.throwIfAborted(); return await fn() } catch (error) { throw errorFrom(error, signal) }
  }
  private target(key: string): FsTarget {
    const path = '/' + key
    return { targetKey: FsTargetKey(this.origin + path), displayPath: this.origin + path.split('/').map(encodeURIComponent).join('/') }
  }
  private key(target: FsTarget): string {
    const prefix = this.origin + '/'
    if (!target.targetKey.startsWith(prefix)) throw new FsError('Target belongs to another file provider.', 'FS_SANDBOX_DENIED')
    const key = target.targetKey.slice(prefix.length)
    if (key) { try { validateKey(key) } catch (error) { throw errorFrom(error) } }
    return key
  }
  override async resolve(path: string, opts: { cwd?: string; signal?: AbortSignal } = {}): Promise<FsTarget> {
    return this.attempt(async () => {
      const parse = (value: string): string => {
        if (value.includes('://')) {
          const url = new URL(value)
          if (`${url.protocol}//${url.host}` !== this.origin || url.search || url.hash || url.username || url.password) throw new FsError('Path belongs to another file provider.', 'FS_SANDBOX_DENIED')
          return decodeURIComponent(url.pathname)
        }
        if (value.includes('\\') || /^[A-Za-z]:/.test(value)) throw new FsError('Use a relative or virtual POSIX path.', 'FS_SANDBOX_DENIED')
        return value
      }
      const input = parse(path)
      const base = parse(opts.cwd ?? '/')
      if (!base.startsWith('/')) throw new FsError('Virtual cwd must be absolute.', 'FS_SANDBOX_DENIED')
      const parts: string[] = []
      for (const part of (input.startsWith('/') ? input : `${base}/${input}`).split('/')) {
        if (!part || part === '.') continue
        if (part === '..') { if (!parts.length) throw new FsError('Path escapes the file namespace.', 'FS_SANDBOX_DENIED'); parts.pop() }
        else parts.push(part)
      }
      const key = parts.join('/')
      if (key) validateKey(key)
      return this.target(key)
    }, opts.signal)
  }
  override processPath(target: FsTarget): string {
    this.key(target)
    throw new FsError('Object storage has no OS process path. Materialize files into a shared execution workspace first.', 'FS_IO_ERROR')
  }
  override fileUrl(target: FsTarget): string {
    this.key(target)
    throw new FsError('Object storage has no file: URL. Use the provider read API.', 'FS_IO_ERROR')
  }
  override contains(parent: FsTarget, child: FsTarget): boolean {
    const base = this.key(parent), path = this.key(child)
    return !base || path === base || path.startsWith(base + '/')
  }
  private directoryVersion(entries: FileMetadata[]): FsVersion {
    return FsVersion(createHash('sha256').update(JSON.stringify(entries.map(({ key, version }) => [key, version]).sort())).digest('hex'))
  }
  override async stat(target: FsTarget, signal?: AbortSignal): Promise<FsInfo | undefined> {
    return this.attempt(async () => {
      const key = this.key(target)
      const info = key ? await this.store.head(key, signal) : undefined
      if (info) return { type: 'file', size: info.size, version: FsVersion(info.version) }
      const children = await this.store.list(key ? key + '/' : '', signal)
      return !key || children.length ? { type: 'directory', version: this.directoryVersion(children) } : undefined
    }, signal)
  }
  override async lstat(path: string, opts?: { cwd?: string }, signal?: AbortSignal): Promise<FsInfo | undefined> {
    return this.stat(await this.resolve(path, { ...opts, signal }), signal)
  }
  override async listDir(target: FsTarget, signal?: AbortSignal): Promise<FsDirEntry[]> {
    return this.attempt(async () => {
      const key = this.key(target), prefix = key ? key + '/' : ''
      if (key && await this.store.head(key, signal)) throw new FsError('Target is a file, not a directory.', 'FS_NOT_DIRECTORY')
      const entries = await this.store.list(prefix, signal)
      if (key && !entries.length) throw new FsError('Directory does not exist.', 'FS_NOT_FOUND')
      const children = new Map<string, FsDirEntry>()
      for (const entry of entries) {
        const tail = entry.key.slice(prefix.length), name = tail.split('/')[0]
        const directory = tail.includes('/')
        const old = children.get(name)
        if (old && old.type !== (directory ? 'directory' : 'file')) throw new FsError('Object names conflict with an implicit directory.', 'FS_IO_ERROR')
        children.set(name, { name, type: directory ? 'directory' : 'file', target: this.target(prefix + name), ...(directory ? {} : { version: FsVersion(entry.version), size: entry.size }) })
      }
      return [...children.values()].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
    }, signal)
  }
  override async readBytes(target: FsTarget, signal: AbortSignal | undefined, maxBytes: number): Promise<Uint8Array> {
    return this.attempt(async () => {
      validateMaxBytes(maxBytes)
      const key = this.key(target)
      if (!key) throw new FsError('Target is not a regular file.', 'FS_NOT_REGULAR_FILE')
      const value = await this.store.get(key, maxBytes, signal)
      if (!value) {
        if ((await this.stat(target, signal))?.type === 'directory') throw new FsError('Target is a directory.', 'FS_NOT_REGULAR_FILE')
        throw new FsError('File does not exist.', 'FS_NOT_FOUND')
      }
      return value.bytes
    }, signal)
  }
  override async readText(target: FsTarget, signal?: AbortSignal): Promise<string> { return decode(await this.readBytes(target, signal, this.maxTextBytes)) }
  override async streamText(target: FsTarget, signal?: AbortSignal): Promise<AsyncIterable<string>> {
    // One capped snapshot avoids mixing versions across independently ranged reads.
    const content = await this.readText(target, signal)
    return (async function* () { signal?.throwIfAborted(); yield content })()
  }
  override async readByteRange(target: FsTarget, range: { offset: number; length: number }, signal?: AbortSignal): Promise<Uint8Array> {
    return this.attempt(async () => {
      validateRange(range)
      const key = this.key(target)
      if (!key) throw new FsError('Target is not a regular file.', 'FS_NOT_REGULAR_FILE')
      const bytes = await this.store.readRange(key, range, signal)
      if (!bytes) {
        if ((await this.stat(target, signal))?.type === 'directory') throw new FsError('Target is a directory.', 'FS_NOT_REGULAR_FILE')
        throw new FsError('File does not exist.', 'FS_NOT_FOUND')
      }
      return bytes
    }, signal)
  }
  private async file(target: FsTarget, expected: { version: FsVersion } | undefined, signal?: AbortSignal): Promise<FileContent> {
    const key = this.key(target)
    const info = await this.stat(target, signal)
    if (info && info.type !== 'file') throw new FsError('Target is not a regular file.', 'FS_NOT_REGULAR_FILE')
    if (!info || (expected && info.version !== expected.version)) throw new FsError('File changed since it was observed.', 'FS_STALE_VERSION')
    const content = await this.store.get(key, this.maxTextBytes, signal)
    if (!content || (expected && content.version !== expected.version)) throw new FsError('File changed since it was observed.', 'FS_STALE_VERSION')
    return content
  }
  private async basis(info: FileMetadata | undefined, signal?: AbortSignal): Promise<string | null> {
    if (!info || info.size >= this.maxTextBytes) return null
    try {
      const file = await this.store.get(info.key, this.maxTextBytes, signal)
      return file && file.version === info.version ? lf(decode(file.bytes)) : null
    } catch (error) { if (signal?.aborted) throw error; return null }
  }
  private async write(target: FsTarget, content: string, expected: FsWriteIntent | undefined, signal?: AbortSignal): Promise<FsWriteOutcome> {
    const key = this.key(target)
    if (!key) throw new FsError('Cannot write the root directory.', 'FS_NOT_REGULAR_FILE')
    if (Buffer.byteLength(content) > this.maxTextBytes) throw new FsError('Text exceeds the configured limit.', 'FS_TOO_LARGE')
    const info = await this.stat(target, signal)
    if (info && info.type !== 'file') throw new FsError('Target is a directory.', 'FS_NOT_REGULAR_FILE')
    if (expected?.kind === 'createIfAbsent' && info) throw new FsError('File already exists; observe it before replacing.', 'FS_NOT_OBSERVED')
    if (expected?.kind === 'replaceIfVersion' && info?.version !== expected.version) throw new FsError('File changed since it was observed.', 'FS_STALE_VERSION')
    for (let parent = posix.dirname(key); parent !== '.'; parent = posix.dirname(parent)) {
      if (await this.store.head(parent, signal)) throw new FsError('A parent path is a file.', 'FS_NOT_DIRECTORY')
    }
    const old = info?.type === 'file' ? { key, version: info.version, size: info.size! } : undefined
    const before = await this.basis(old, signal)
    const condition: PutCondition = expected?.kind === 'replaceIfVersion' ? { version: expected.version } : old ? { version: old.version } : { absent: true }
    let result: FileMetadata
    try { result = await this.store.put(key, Buffer.from(content), condition, signal) }
    catch (error) { if (error instanceof StoreError && error.code === 'CONFLICT' && expected?.kind === 'createIfAbsent') throw new FsError('File already exists; observe it before replacing.', 'FS_NOT_OBSERVED'); throw error }
    return { operation: old ? 'update' : 'create', version: FsVersion(result.version), before, after: lf(content) }
  }
  override async writeText(target: FsTarget, content: string, expected?: FsWriteIntent, signal?: AbortSignal): Promise<FsWriteOutcome> {
    return this.attempt(async () => {
      for (let retry = 0; ; retry++) {
        try { return await this.write(target, content, expected, signal) }
        catch (error) { if (expected || retry >= 15 || !(error instanceof StoreError) || error.code !== 'CONFLICT') throw error }
      }
    }, signal)
  }
  private async edit(target: FsTarget, transform: (before: string) => string, expected?: { version: FsVersion }, signal?: AbortSignal): Promise<FsEditOutcome> {
    return this.attempt(async () => {
      for (let retry = 0; ; retry++) {
        const original = await this.file(target, expected, signal), raw = decode(original.bytes), before = lf(raw), after = transform(before)
        const bytes = Buffer.from(restore(after, raw))
        if (bytes.length > this.maxTextBytes) throw new FsError('Text exceeds the configured limit.', 'FS_TOO_LARGE')
        try {
          const value = await this.store.put(original.key, bytes, { version: original.version }, signal)
          return { version: FsVersion(value.version), before, after }
        } catch (error) { if (expected || retry >= 15 || !(error instanceof StoreError) || error.code !== 'CONFLICT') throw error }
      }
    }, signal)
  }
  override async editText(target: FsTarget, edit: FsEditRequest, expected?: { version: FsVersion }, signal?: AbortSignal): Promise<FsEditOutcome> {
    return this.edit(target, before => {
      const old = lf(edit.oldString), replacement = lf(edit.newString)
      if (!old || !before.includes(old)) throw new FsError('Literal edit text was not found.', 'FS_EDIT_NOT_FOUND')
      const count = before.split(old).length - 1
      if (!edit.replaceAll && count > 1) throw new FsError('Literal edit is ambiguous.', 'FS_AMBIGUOUS_EDIT')
      return before.split(old).join(replacement)
    }, expected, signal)
  }
  private patch(before: string, hunks: readonly PatchHunk[]): string {
    const result = applyHunks(before, hunks)
    if (!result.ok) throw new FsError('Patch does not match the current file.', 'FS_PATCH_MISMATCH')
    return result.after
  }
  override async patchText(target: FsTarget, hunks: readonly PatchHunk[], expected?: { version: FsVersion }, signal?: AbortSignal): Promise<FsEditOutcome> {
    return this.edit(target, before => this.patch(before, hunks), expected, signal)
  }
  override async deleteFile(target: FsTarget, expected?: { version: FsVersion }, signal?: AbortSignal): Promise<FsDeleteOutcome> {
    return this.attempt(async () => {
      const key = this.key(target), info = await this.stat(target, signal)
      if (info && info.type !== 'file') throw new FsError('Target is not a regular file.', 'FS_NOT_REGULAR_FILE')
      if (!info || expected && info.version !== expected.version) throw new FsError('File changed since it was observed.', 'FS_STALE_VERSION')
      const before = await this.basis({ key, version: info.version, size: info.size! }, signal)
      await this.store.delete(key, info.version, signal)
      return { before }
    }, signal)
  }
  override async moveFile(source: FsTarget, destination: FsTarget, options: { hunks?: readonly PatchHunk[]; expectedSource?: { version: FsVersion }; expectedDestination?: FsWriteIntent }, signal?: AbortSignal): Promise<FsMoveOutcome> {
    return this.attempt(async () => {
      if (this.key(source) === this.key(destination)) throw new FsError('Cannot move a file to itself.', 'FS_SAME_TARGET')
      const original = await this.file(source, options.expectedSource, signal), raw = decode(original.bytes), before = lf(raw)
      const text = options.hunks ? this.patch(before, options.hunks) : before
      signal?.throwIfAborted()
      // Publication is the cancellation boundary; always finish or report source retention.
      const outcome = await this.writeText(destination, restore(text, raw), options.expectedDestination)
      try { await this.store.delete(original.key, original.version) }
      catch (error) { const failure = errorFrom(error); return { sourceBefore: before, destination: outcome, sourceDeleted: false, sourceFailure: { code: failure.code, message: failure instanceof Error ? failure.message : String(failure) } } }
      return { sourceBefore: before, destination: outcome, sourceDeleted: true }
    }, signal)
  }
}
