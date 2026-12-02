/** Enterprise adapters for the public rc.3 execution services. */
import { pathToFileURL } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import { FileSystem, type FsTarget } from '@deepseek-ai/dsh-fs'
import { executionAttachmentPath } from './execution-attachments.js'
import { SandboxProvider, type SandboxMode } from '@deepseek-ai/dsh-sandbox'
import { ShellExecutor } from '@deepseek-ai/dsh-shell'
import { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import type { ExecutionProvider, SshExecutionScope } from './central-execution.js'
import { EnvironmentError } from './types.js'

type ScopeFor = (caller: Context) => SshExecutionScope
type SandboxModeSource = () => SandboxMode

export function providerForScope<Key extends ExecutionProvider>(scope: SshExecutionScope, key: Key): Context[Key] {
  const provider = scope.context.get(key)
  if (provider === undefined) {
    throw new EnvironmentError('EXECUTION_PROVIDER_UNAVAILABLE', 'The requested execution provider is unavailable')
  }
  return provider
}

export class AccountFileSystem extends FileSystem {
  private readonly targets = new WeakMap<FsTarget, SshExecutionScope>()

  constructor(ctx: Context, private readonly scopeFor: ScopeFor, private readonly mode: SandboxModeSource) {
    super(ctx)
  }

  override get sandboxMode() { return this.mode() }

  async resolve(...args: Parameters<FileSystem['resolve']>) {
    const scope = this.scopeFor(this.ctx)
    const target = await providerForScope(scope, 'fs').resolve(...args)
    this.targets.set(target, scope)
    return target
  }

  private forTargets(...targets: FsTarget[]): FileSystem {
    const scope = this.scopeFor(this.ctx)
    if (targets.some(target => this.targets.get(target) !== scope)) {
      throw new EnvironmentError('EXECUTION_TARGET_MISMATCH', 'File target does not belong to the selected SSH scope')
    }
    return providerForScope(scope, 'fs')
  }

  processPath(target: FsTarget) { return this.forTargets(target).processPath(target) }
  override processPathFromHostPath(hostPath: string): string | undefined {
    return executionAttachmentPath(hostPath)
  }
  fileUrl(target: FsTarget) {
    const provider = this.forTargets(target)
    return process.platform === 'win32'
      ? pathToFileURL(provider.processPath(target), { windows: false }).href
      : provider.fileUrl(target)
  }
  contains(parent: FsTarget, child: FsTarget) { return this.forTargets(parent, child).contains(parent, child) }

  lstat(...args: Parameters<FileSystem['lstat']>) {
    return providerForScope(this.scopeFor(this.ctx), 'fs').lstat(...args)
  }
  stat(...args: Parameters<FileSystem['stat']>) { return this.forTargets(args[0]).stat(...args) }
  readText(...args: Parameters<FileSystem['readText']>) { return this.forTargets(args[0]).readText(...args) }
  streamText(...args: Parameters<FileSystem['streamText']>) { return this.forTargets(args[0]).streamText(...args) }
  readBytes(...args: Parameters<FileSystem['readBytes']>) { return this.forTargets(args[0]).readBytes(...args) }
  readByteRange(...args: Parameters<FileSystem['readByteRange']>) { return this.forTargets(args[0]).readByteRange(...args) }
  override watch(...args: Parameters<FileSystem['watch']>) { return this.forTargets(args[0]).watch(...args) }

  async listDir(...args: Parameters<FileSystem['listDir']>) {
    const scope = this.scopeFor(this.ctx)
    const entries = await this.forTargets(args[0]).listDir(...args)
    for (const { target } of entries) this.targets.set(target, scope)
    return entries
  }

  writeText(...args: Parameters<FileSystem['writeText']>) { return this.forTargets(args[0]).writeText(...args) }
  editText(...args: Parameters<FileSystem['editText']>) { return this.forTargets(args[0]).editText(...args) }
  patchText(...args: Parameters<FileSystem['patchText']>) { return this.forTargets(args[0]).patchText(...args) }
  deleteFile(...args: Parameters<FileSystem['deleteFile']>) { return this.forTargets(args[0]).deleteFile(...args) }
  moveFile(...args: Parameters<FileSystem['moveFile']>) { return this.forTargets(args[0], args[1]).moveFile(...args) }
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
  bashWorkdir: () => string | undefined): void {
  new AccountFileSystem(ctx, scopeFor, mode)
  new AccountSubprocess(ctx, scopeFor)
  new AccountSandbox(ctx, scopeFor)
  new AccountShell(ctx, scopeFor, mode, bashWorkdir)
}
