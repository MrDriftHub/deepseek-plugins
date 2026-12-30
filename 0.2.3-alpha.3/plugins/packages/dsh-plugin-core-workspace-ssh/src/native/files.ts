import { createHash } from 'node:crypto'
import { posix } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import type { ClientChannel } from 'ssh2'
import { FileSystem, FsError, FsTargetKey, type FsEditRequest, type FsErrorCode, type FsInfo, type FsMoveOutcome,
  type FsPathInfo, type FsTarget, type FsVersion, type FsWriteBytesOutcome, type FsWriteIntent } from '@deepseek-ai/dsh-fs'
import { applyHunks, type PatchHunk } from '@deepseek-ai/dsh-fs-patch'
import type { SandboxExecutionPolicy } from '@deepseek-ai/dsh-sandbox'
import { connection, CommandFailure } from './connection.js'
import { python, listing, metadata, read, publish } from '../commands/file-commands.js'

const errors: Record<number, FsErrorCode> = {
  70: 'FS_NOT_FOUND', 71: 'FS_NOT_DIRECTORY', 72: 'FS_PERMISSION_DENIED', 73: 'FS_STALE_VERSION',
  74: 'FS_TOO_LARGE', 75: 'FS_NOT_REGULAR_FILE', 76: 'FS_ALREADY_EXISTS', 77: 'FS_ABORTED', 78: 'FS_SANDBOX_DENIED',
}
const textLimit = 16 * 1024 * 1024
const contextMarkers = new Set(['.git', 'AGENTS.md', 'AGENTS.local.md', 'CLAUDE.md', 'CLAUDE.local.md'])
const skillDirectory = /\/(?:\.dsh|\.agents|dsh-agent-preset)\/skills$/
type Observation = { readonly item?: FsPathInfo; readonly absent: boolean }
type Expected = { version: FsVersion }
type Options = { cwd?: string; signal?: AbortSignal }
type Published = FsWriteBytesOutcome & { sourceFailure?: string }
const replace = (version: FsVersion): FsWriteIntent => ({ kind: 'replaceIfVersion', version })

function writeRoots(home: string | undefined, policy: SandboxExecutionPolicy, paths: string[]) {
  if (!home || (policy.mode !== 'workspace-write' && policy.mode !== 'danger-full-access')) {
    throw new FsError('SSH file writes are not allowed in this scope', 'FS_SANDBOX_DENIED')
  }
  const within = (path: string, root: string) => path === root || path.startsWith(root + '/')
  const canonical = (path: string) => typeof path === 'string' && path !== '/' && !/[\0\r\n]/.test(path)
    && posix.resolve('/', path) === path
  const allowed = (root: string) => canonical(root) && (within(root, home) || within(root, '/tmp')
    || (home === '/root' && within(root, '/home/.rag')))
  if (!allowed(policy.workspaceRoot)) throw new FsError('Invalid account storage root', 'FS_SANDBOX_DENIED')
  const roots = policy.mode === 'workspace-write'
    ? [policy.workspaceRoot, ...policy.additionalWritableRoots ?? [], '/tmp']
    : [home, '/tmp']
  if (policy.mode === 'danger-full-access' && within(policy.workspaceRoot, '/home/.rag')) roots.push(policy.workspaceRoot)
  if (!roots.every(allowed) || !paths.every(path => canonical(path) && roots.some(root => path.startsWith(root + '/')))) {
    throw new FsError('Path is outside the writable workspace', 'FS_SANDBOX_DENIED')
  }
  return [home, JSON.stringify([...new Set(roots)])]
}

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

type ObservationResult = Observation | CommandFailure

/** A single, idle-expiring read-only channel owned by one execution scope.
 * Pipeline fresh probes that share cancellation, never filesystem results. */
class MetadataChannel {
  private channel?: ClientChannel
  private idle?: NodeJS.Timeout
  private sequence = 0
  private tail = Promise.resolve()
  private pending?: {
    signal?: AbortSignal
    paths: string[]
    results: Promise<ObservationResult[]>
  }
  private readonly disposed = new AbortController()

  constructor(private readonly ssh: ReturnType<typeof connection>) {
    ssh.connectionSignal.addEventListener('abort', () => this.dispose(), { once: true, signal: this.disposed.signal })
  }

  get active() { return !!this.channel }

  dispose() {
    this.disposed.abort()
    this.close()
  }

  private close() {
    clearTimeout(this.idle)
    const channel = this.channel
    this.channel = undefined
    channel?.close()
  }

  async lookup(path: string, signal?: AbortSignal): Promise<Observation> {
    try {
      signal?.throwIfAborted()
      this.ssh.connectionSignal.throwIfAborted()
      this.disposed.signal.throwIfAborted()
      if (path.length >= 4096 || Buffer.byteLength(path) >= 4096 || /\p{Cs}/u.test(path)) throw new Error('Invalid metadata path')
      if (!this.pending || this.pending.signal !== signal || this.pending.paths.length >= 32) {
        const paths: string[] = []
        this.pending = { signal, paths, results: this.enqueue(paths, signal) }
      }
      const index = this.pending.paths.push(path) - 1
      const observation = (await this.pending.results)[index]
      signal?.throwIfAborted()
      this.ssh.connectionSignal.throwIfAborted()
      this.disposed.signal.throwIfAborted()
      if (observation instanceof CommandFailure) throw observation
      return observation
    } catch (cause) {
      const code = cause instanceof CommandFailure ? errors[cause.code ?? -1] : undefined
      throw new FsError('SSH metadata lookup failed', signal?.aborted ? 'FS_ABORTED' : code ?? 'FS_IO_ERROR', { cause })
    }
  }

  private enqueue(paths: string[], signal?: AbortSignal) {
    const life = AbortSignal.any([this.disposed.signal, this.ssh.connectionSignal, AbortSignal.timeout(30000),
      ...signal ? [signal] : []])
    const operation = this.tail.then(() => {
      if (this.pending?.paths === paths) this.pending = undefined
      return this.request(paths, life)
    })
    this.tail = operation.then(() => {}, () => {})
    return new Promise<ObservationResult[]>((resolve, reject) => {
      const abort = () => reject(life.reason)
      life.addEventListener('abort', abort, { once: true })
      operation.then(resolve, reject).finally(() => life.removeEventListener('abort', abort))
    })
  }

  private async request(paths: readonly string[], life: AbortSignal): Promise<ObservationResult[]> {
    life.throwIfAborted()
    clearTimeout(this.idle)
    if (!this.channel) {
      const channel = await this.ssh.open(['/usr/bin/python3', '-I', '-B', '-S', '-u', '-c', metadata], '/', life)
      this.channel = channel
      const closed = () => { if (this.channel === channel) this.close() }
      channel.on('error', closed).once('close', closed).once('end', closed)
      channel.stderr.resume()
    }
    const channel = this.channel
    const first = this.sequence + 1
    const payload = paths.map(path => JSON.stringify([++this.sequence, path]) + '\n').join('')
    try {
      life.throwIfAborted()
      const lines = await new Promise<string[]>((resolve, reject) => {
        const replies: string[] = []
        let buffer = ''
        const finish = (ok: boolean) => {
          life.removeEventListener('abort', fail)
          channel.off('data', data).off('error', fail).off('end', fail).off('close', fail)
          if (ok) resolve(replies)
          else reject(new Error('SSH metadata channel interrupted'))
        }
        const fail = () => finish(false)
        const data = (part: Buffer) => {
          if (buffer.length + part.length > 1024 * (paths.length - replies.length)) return fail()
          buffer += part.toString('latin1')
          let end
          while ((end = buffer.indexOf('\n')) !== -1) {
            if (end >= 1024 || !/^[ -~]+$/.test(buffer.slice(0, end))) return fail()
            replies.push(buffer.slice(0, end))
            buffer = buffer.slice(end + 1)
            if (replies.length === paths.length) return finish(!buffer.length)
          }
          if (buffer.length >= 1024) fail()
        }
        life.addEventListener('abort', fail, { once: true })
        channel.on('data', data).once('error', fail).once('end', fail).once('close', fail)
        try { channel.write(payload) } catch { fail() }
      })
      life.throwIfAborted()
      return lines.map((line, index) => {
        const row = JSON.parse(line)
        if (!Array.isArray(row) || row.length !== 4) throw new Error('Invalid metadata reply')
        const [id, status, item, absent] = row
        if (id !== first + index || !Number.isInteger(status) || typeof absent !== 'boolean') throw new Error('Invalid metadata reply')
        if (status) {
          if (item !== null || absent) throw new Error('Invalid metadata failure')
          return new CommandFailure(status, 'SSH metadata lookup failed')
        }
        if (item !== null && (absent || !['file', 'directory', 'symlink', 'other'].includes(item.type)
          || typeof item.version !== 'string' || !Number.isFinite(item.size))) throw new Error('Invalid file metadata')
        return { item: item ?? undefined, absent }
      })
    } catch (error) {
      this.close()
      throw error
    } finally {
      if (this.channel === channel) this.idle = setTimeout(() => this.close(), 10_000).unref()
    }
  }
}

export class NativeFiles extends FileSystem {
  static inject = ['ssh', 'sandboxPolicy']
  private readonly ssh = connection(this.ctx)
  private readonly probes = new MetadataChannel(this.ssh)

  constructor(ctx: Context) {
    super(ctx)
    ctx.effect(() => () => this.probes.dispose(), 'ssh: metadata channel')
  }

  override get sandboxMode() { return this.ctx.get('sandboxPolicy')!.defaultMode }
  private readonly issued = new WeakMap<FsTarget, string>()

  // The system-only shared document publisher has no workspace.
  private visible(path: string) {
    if (this.ssh.accountHome !== '/root') return true
    if (/^\/root\/\.(?:ssh|bashrc|bash_profile|bash_login|profile|pam_environment)(?:\/|$)/.test(path)) return false
    return path === '/root' || path.startsWith('/root/') || path === '/home/.rag' ||
      path.startsWith('/home/.rag/') || /^\/tmp\/[^/]+$/.test(path)
  }

  private checkPath(path: string) {
    // The instruction loader probes project markers all the way up to /.
    // Keep these probes outside the account invisible without looking them up as root.
    if (this.ssh.accountHome === '/root' && posix.dirname(path) === '/' && path !== '/root') {
      throw new FsError('Outside account namespace', 'FS_NOT_FOUND')
    }
    if (!this.visible(path)) throw new FsError('Path outside the administrator file scope', 'FS_PERMISSION_DENIED')
    return path
  }

  private target(path: string, requested: string) {
    this.checkPath(path)
    const target = Object.freeze({ targetKey: FsTargetKey(path), displayPath: path })
    this.issued.set(target, requested)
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
    return this.checkPath(posix.resolve(cwd, path))
  }

  // Cold marker probes need no process. After the cwd check, one fresh,
  // pinned lookup replaces four sequential SFTP parent and leaf probes.
  private async missingMarker(path: string, signal?: AbortSignal) {
    if (this.probes.active && (contextMarkers.has(posix.basename(path)) || skillDirectory.test(path))) {
      try { return (await this.probes.lookup(path, signal)).absent }
      catch (error) {
        // A symbolic parent can also yield ENOTDIR with O_NOFOLLOW.
        // Such paths require normal realpath -m resolution.
        if (error instanceof FsError && error.code === 'FS_NOT_DIRECTORY') return false
        throw error
      }
    }
    if (!contextMarkers.has(posix.basename(path))) return false
    const parent = posix.dirname(path)
    if (await this.ssh.realpath(parent, signal) !== parent) return false
    if (await this.ssh.lstat(path, signal)) return false
    // SFTP can report NO_SUCH_FILE for a non-directory ancestor too.
    return (await this.ssh.lstat(parent, signal))?.isDirectory() === true
      && await this.ssh.realpath(parent, signal) === parent
  }

  private pathFailure(cause: unknown, signal?: AbortSignal): never {
    if (cause instanceof FsError) throw cause
    const denied = cause instanceof Error && 'code' in cause && cause.code === 3
    throw new FsError('SFTP path resolution failed', signal?.aborted ? 'FS_ABORTED'
      : denied ? 'FS_PERMISSION_DENIED' : 'FS_IO_ERROR', { cause })
  }

  async resolve(path: string, options?: Options) {
    const absolute = this.absolute(path, options?.cwd)
    try {
      const warm = this.probes.active
      if (warm && await this.missingMarker(absolute, options?.signal)) return this.target(absolute, absolute)
      const existing = await this.ssh.realpath(absolute, options?.signal)
      if (existing) return this.target(existing, absolute)
      if (!warm && await this.missingMarker(absolute, options?.signal)) return this.target(absolute, absolute)
    } catch (cause) {
      this.pathFailure(cause, options?.signal)
    }
    const result = await this.invoke(['/usr/bin/realpath', '-m', '-z', '--', absolute], options?.signal)
    if (!result.length || result.at(-1) !== 0 || result[0] !== 47) throw new FsError('Invalid SSH realpath', 'FS_IO_ERROR')
    return this.target(result.subarray(0, -1).toString(), absolute)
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
    return (await this.probes.lookup(this.absolute(path, options?.cwd), signal ?? options?.signal)).item
  }
  async stat(target: FsTarget, signal?: AbortSignal): Promise<FsInfo | undefined> {
    const path = this.processPath(target)
    try {
      if (!this.probes.active && await this.missingMarker(path, signal)) return undefined
    } catch (cause) {
      this.pathFailure(cause, signal)
    }
    const info = await this.lstat(path, undefined, signal)
    if (info?.type === 'symlink') throw new FsError('Target changed', 'FS_STALE_VERSION')
    return info as FsInfo | undefined
  }
  async listDir(target: FsTarget, signal?: AbortSignal) {
    const directory = this.processPath(target)
    if (this.ssh.accountHome === '/root' && directory.startsWith('/tmp/')) {
      throw new FsError('Private output files only', 'FS_PERMISSION_DENIED')
    }
    if (this.probes.active && skillDirectory.test(directory) && (await this.probes.lookup(directory, signal)).absent) {
      throw new FsError('Missing skill directory', 'FS_NOT_FOUND')
    }
    const rows: (FsInfo & { name: string; path: string })[] = JSON.parse(
      (await this.invoke([...python, listing, directory], signal)).toString())
    return rows.filter(row => this.visible(row.path) && this.visible(posix.join(directory, row.name)))
      .map(({ path, ...item }) => ({ ...item, target: this.target(path, posix.join(this.issued.get(target)!, item.name)) }))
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
    // Resolution follows symlinks for reads. Never turn that into a writable
    // alias, including a link into the otherwise writable temporary directory.
    if (this.issued.get(target) !== path || (source && this.issued.get(source.target) !== src)) {
      throw new FsError('Cannot modify a file through a symbolic link', 'FS_SANDBOX_DENIED')
    }
    const guard = !expected ? 'any' : expected.kind === 'createIfAbsent' ? 'absent' : expected.version
    // File mutations run only the fixed publisher as the authenticated account.
    // The server pins every grant and both sides of a move before publishing.
    const grants = writeRoots(this.ssh.accountHome, policy, source ? [src, path] : [path])
    const command = [...python, publish, path, guard, data ? String(data.length) : 'delete', src, source?.version ?? '',
      data ? createHash('sha256').update(data).digest('hex') : '', ...grants]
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
