/** Enterprise adapters for the public RC execution services. */
import { posix } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import { FileSystem, FsError, type FsTarget } from '@deepseek-ai/dsh-fs'
import { isAttachmentName } from '../attachments/attachment-path.js'
import { executionAttachmentPath } from '../attachments/execution-attachments.js'
import { officeOutputPath } from '../files/office-output.js'
import { SandboxProvider, type SandboxMode } from '@deepseek-ai/dsh-sandbox'
import { ShellExecutor } from '@deepseek-ai/dsh-shell'
import { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { requireByteWriter, type ByteWrite } from './byte-writer.js'
import type { ExecutionProvider } from './central-execution.js'
import type { ExecutionScope } from './workspace-execution.js'
import { EnvironmentError } from '../types.js'

type ScopeFor = (caller: Context) => ExecutionScope
type SandboxModeSource = () => SandboxMode

export interface OrdinaryToolFiles {
  readonly root: string
  readonly inputs?: ReadonlySet<string>
  readonly catalog?: { readonly path?: string }
  readonly signal: AbortSignal
}

function outside(): never {
  throw new EnvironmentError('EXECUTION_TARGET_MISMATCH', '普通对话只能访问本次对话目录中的普通文件和目录。')
}

function localPath(files: OrdinaryToolFiles, path: string, cwd?: string): string {
  const { root } = files
  if (/[\\\0\r\n]/.test(path) || path.split('/').includes('..')) outside()
  const absolute = posix.resolve(root, cwd ?? '.', path)
  if (files.inputs?.has(absolute)) return absolute
  if (absolute !== root && !absolute.startsWith(root + '/')) outside()
  return absolute
}

/** Do not trust displayPath, path prefixes alone, or the target of a
 * previously resolved link. lstat also catches dangling links on creation. */
async function checkedTarget(fs: FileSystem, files: OrdinaryToolFiles, path: string, signal = files.signal) {
  const root = files.inputs?.has(path) ? posix.dirname(path) : files.root
  files.signal.throwIfAborted()
  const base = await fs.resolve(root, { signal })
  if (fs.processPath(base) !== root || (await fs.lstat(root, undefined, signal))?.type !== 'directory') outside()
  if (path === root) return base
  let parent = root
  for (const component of posix.relative(root, path).split('/')) {
    parent += '/' + component
    const entry = await fs.lstat(parent, undefined, signal)
    if (!entry) break
    if (entry.type !== 'file' && entry.type !== 'directory') outside()
  }
  const target = await fs.resolve(path, { signal })
  if (!fs.contains(base, target) || fs.processPath(target) !== path) outside()
  return target
}

export function providerForScope<Key extends ExecutionProvider>(scope: ExecutionScope, key: Key): Context[Key] {
  const provider = scope.context.get(key)
  if (provider === undefined) {
    throw new EnvironmentError('EXECUTION_PROVIDER_UNAVAILABLE', 'The requested execution provider is unavailable')
  }
  return provider
}

export class AccountFileSystem extends FileSystem {
  protected readonly readOnly: boolean = false
  private readonly targets = new WeakMap<FsTarget, ExecutionScope>()

  constructor(ctx: Context, private readonly scopeFor: ScopeFor, private readonly mode: SandboxModeSource,
    private readonly toolFiles: () => OrdinaryToolFiles | undefined = () => undefined) {
    super(ctx)
  }

  override get sandboxMode() { return this.mode() }

  async resolve(...args: Parameters<FileSystem['resolve']>) {
    const scope = this.scopeFor(this.ctx)
    const fs = providerForScope(scope, 'fs')
    const files = this.toolFiles()
    let target: FsTarget
    if (!files) target = await fs.resolve(...args)
    else if (files.catalog && posix.resolve(files.root, args[1]?.cwd ?? '.', args[0]) !== files.root) {
      target = await fs.resolve(...args)
      if (fs.processPath(target) !== files.catalog.path) outside()
    } else {
      target = await checkedTarget(fs, files, localPath(files, args[0], args[1]?.cwd), args[1]?.signal)
    }
    this.targets.set(target, scope)
    return target
  }

  private forTargets(...targets: FsTarget[]): FileSystem {
    const scope = this.scopeFor(this.ctx)
    if (targets.some(target => this.targets.get(target) !== scope)) {
      throw new EnvironmentError('EXECUTION_TARGET_MISMATCH', 'File target does not belong to the selected SSH scope')
    }
    const fs = providerForScope(scope, 'fs')
    const files = this.toolFiles()
    if (files) for (const target of targets) {
      const path = fs.processPath(target)
      if (files.catalog ? path !== files.root && files.catalog.path !== path : localPath(files, path) !== path) outside()
    }
    return fs
  }

  private async use<T>(targets: FsTarget[], write: boolean, operate: (fs: FileSystem) => Promise<T>): Promise<T> {
    const fs = this.forTargets(...targets)
    const files = this.toolFiles()
    if (write && this.readOnly) throw new FsError('Read-only workspace view', 'FS_SANDBOX_DENIED')
    if (files?.catalog && write) outside()
    if (files) {
      for (const target of targets) {
        const path = fs.processPath(target)
        if (files.catalog && path !== files.root) continue
        if (write && (path === files.root || files.inputs?.has(path)
          || (posix.dirname(path) === files.root && isAttachmentName(posix.basename(path))))) outside()
        if ((await checkedTarget(fs, files, path)).targetKey !== target.targetKey) outside()
      }
      // Pin the binding across the asynchronous checks and any SSH reconnect.
      this.forTargets(...targets)
    }
    return operate(fs)
  }

  processPath(target: FsTarget) { return this.forTargets(target).processPath(target) }
  override processPathFromHostPath(hostPath: string): string | undefined {
    const path = officeOutputPath(hostPath) ?? executionAttachmentPath(hostPath)
    const files = this.toolFiles()
    if (path && files && localPath(files, path) !== path) outside()
    return path
  }
  fileUrl(target: FsTarget) {
    const provider = this.forTargets(target)
    return process.platform === 'win32'
      ? pathToFileURL(provider.processPath(target), { windows: false }).href
      : provider.fileUrl(target)
  }
  contains(parent: FsTarget, child: FsTarget) { return this.forTargets(parent, child).contains(parent, child) }

  async lstat(...args: Parameters<FileSystem['lstat']>) {
    const fs = providerForScope(this.scopeFor(this.ctx), 'fs')
    const files = this.toolFiles()
    if (!files) return fs.lstat(...args)
    if (files.catalog && args[0] !== files.root) {
      if (files.catalog.path === undefined || args[0] !== files.catalog.path) outside()
      return fs.lstat(...args)
    }
    const path = localPath(files, args[0], args[1]?.cwd)
    await checkedTarget(fs, files, path, args[2])
    return fs.lstat(path, undefined, args[2])
  }
  stat(...args: Parameters<FileSystem['stat']>) { return this.use([args[0]], false, fs => fs.stat(...args)) }
  readText(...args: Parameters<FileSystem['readText']>) { return this.use([args[0]], false, fs => fs.readText(...args)) }
  streamText(...args: Parameters<FileSystem['streamText']>) { return this.use([args[0]], false, fs => fs.streamText(...args)) }
  readBytes(...args: Parameters<FileSystem['readBytes']>) { return this.use([args[0]], false, fs => fs.readBytes(...args)) }
  readByteRange(...args: Parameters<FileSystem['readByteRange']>) { return this.use([args[0]], false, fs => fs.readByteRange(...args)) }
  override watch(...args: Parameters<FileSystem['watch']>) { return this.use([args[0]], false, fs => fs.watch(...args)) }

  async listDir(...args: Parameters<FileSystem['listDir']>) {
    const scope = this.scopeFor(this.ctx)
    const files = this.toolFiles()
    const entries = await this.use([args[0]], false, async fs => {
      const children = await fs.listDir(...args)
      if (!files) return children
      const directory = fs.processPath(args[0])
      return children.filter(({ name, target }) => name !== '.' && name !== '..' && !/[/\\\0\r\n]/.test(name)
        && fs.contains(args[0], target) && fs.processPath(target) === directory + '/' + name)
    })
    for (const { target } of entries) this.targets.set(target, scope)
    return entries
  }

  writeBytes(...args: ByteWrite) {
    return this.use([args[0]], true, fs => {
      requireByteWriter(fs)
      return fs.writeBytes(...args)
    })
  }
  writeText(...args: Parameters<FileSystem['writeText']>) { return this.use([args[0]], true, fs => fs.writeText(...args)) }
  editText(...args: Parameters<FileSystem['editText']>) { return this.use([args[0]], true, fs => fs.editText(...args)) }
  patchText(...args: Parameters<FileSystem['patchText']>) { return this.use([args[0]], true, fs => fs.patchText(...args)) }
  deleteFile(...args: Parameters<FileSystem['deleteFile']>) { return this.use([args[0]], true, fs => fs.deleteFile(...args)) }
  moveFile(...args: Parameters<FileSystem['moveFile']>) { return this.use([args[0], args[1]], true, fs => fs.moveFile(...args)) }
}

export class AccountSubprocess extends SubprocessRuntime {
  constructor(ctx: Context, private readonly scopeFor: ScopeFor) { super(ctx) }

  private get provider(): SubprocessRuntime { return providerForScope(this.scopeFor(this.ctx), 'subprocess') }

  resolveExecutable(...args: Parameters<SubprocessRuntime['resolveExecutable']>) { return this.provider.resolveExecutable(...args) }
  terminalEnvironment(...args: Parameters<SubprocessRuntime['terminalEnvironment']>) { return this.provider.terminalEnvironment(...args) }
  spawn(...args: Parameters<SubprocessRuntime['spawn']>) { return this.provider.spawn(...args) }
  spawnTerminal(...args: Parameters<SubprocessRuntime['spawnTerminal']>) { return this.provider.spawnTerminal(...args) }
}

class AccountSandbox extends SandboxProvider {
  constructor(ctx: Context, private readonly scopeFor: ScopeFor) { super(ctx) }

  confine(...args: Parameters<SandboxProvider['confine']>) {
    return providerForScope(this.scopeFor(this.ctx), 'sandbox').confine(...args)
  }
}

class AccountShell extends ShellExecutor {
  constructor(ctx: Context, private readonly scopeFor: ScopeFor, private readonly mode: SandboxModeSource,
    private readonly bashWorkdir: () => string | undefined) { super(ctx) }

  override get sandboxMode() { return this.mode() }

  resolve(request: Parameters<ShellExecutor['resolve']>[0]) {
    const provider = providerForScope(this.scopeFor(this.ctx), 'shell')
    const workdir = this.bashWorkdir()
    return provider.resolve(workdir === undefined ? request : { ...request, workdir })
  }

  execute(...args: Parameters<ShellExecutor['execute']>) {
    return providerForScope(this.scopeFor(this.ctx), 'shell').execute(...args)
  }
}

export function mountExecutionAdapters(ctx: Context, mode: SandboxModeSource, scopeFor: ScopeFor,
  bashWorkdir: () => string | undefined, toolFiles: () => OrdinaryToolFiles | undefined = () => undefined): void {
  const processScope = (caller: Context) => {
    if (toolFiles()) throw new EnvironmentError('EXECUTION_PROVIDER_UNAVAILABLE', '普通对话无法执行系统命令。')
    return scopeFor(caller)
  }
  new AccountFileSystem(ctx, scopeFor, mode, toolFiles)
  new AccountSubprocess(ctx, processScope)
  new AccountSandbox(ctx, processScope)
  new AccountShell(ctx, processScope, mode, bashWorkdir)
}
