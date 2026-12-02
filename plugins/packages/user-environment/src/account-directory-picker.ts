/** Provide the stock Workspace browse flow through the caller's verified Linux SSH scope. */
import { posix } from 'node:path'
import { AsyncLocalStorage } from 'node:async_hooks'
import type { Context } from '@deepseek-ai/cordis'
import { DirectoryPickerController } from '@deepseek-ai/dsh-api-workspace-controller'
import { DirectoryPicker, DirectoryPickerError } from '@deepseek-ai/dsh-host-directory-picker'
import type { DirectoryEntry, DirectoryPickerBrowseCapability } from '@deepseek-ai/dsh-host-directory-picker'
import { RemoteError, type PeerScope, type RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol'
import { providerForScope } from './execution-adapter.js'
import type { WorkspaceExecutionV1 } from './workspace-execution.js'
import type { SshExecutionScope } from './central-execution.js'

type Execution = Pick<WorkspaceExecutionV1, 'version' | 'openScope'>
interface AccountAuthority {
  identityOf(peer: PeerScope): { readonly user: { readonly id: string } } | undefined
}

const maxEntries = 1000
const invalidPathCharacter = /[\\\p{Cc}]/u
const browseFailure = {
  'directory-unreadable': 'directory-picker/unreadable',
  'directory-exists': 'directory-picker/exists',
  'directory-create-failed': 'directory-picker/create-failed',
} as const

function inside(home: string, path: string): boolean {
  return posix.isAbsolute(path) && !invalidPathCharacter.test(path) && (path === home || path.startsWith(home + '/'))
}

function childName(name: string): boolean {
  return name.trim() !== '' && name !== '.' && name !== '..' && !name.includes('/')
    && !invalidPathCharacter.test(name) && Buffer.byteLength(name) <= 255
}

function crumbsOf(home: string, path: string): DirectoryEntry[] {
  const crumbs: DirectoryEntry[] = []
  for (let crumb = path; ; crumb = posix.dirname(crumb)) {
    crumbs.unshift({ name: posix.basename(crumb), path: crumb, hidden: false })
    if (crumb === home) return crumbs
  }
}

// mkdir is absent from the released FileSystem service. A fixed argv program
// changes to the checked physical parent before making a single relative child.
const makeChild = [
  'set -eu',
  'cd -P -- "$2" || exit 20',
  'parent=$(pwd -P) || exit 20',
  '[ "$parent" = "$2" ] || exit 20',
  'case "$parent" in "$1"|"$1"/*) ;; *) exit 20 ;; esac',
  'umask 077',
  '/usr/bin/mkdir -- "./$3" && exit 0',
  'if [ -e "./$3" ] || [ -L "./$3" ]; then exit 21; fi',
  'exit 20',
].join('\n')

class AccountDirectoryPicker extends DirectoryPicker {
  private readonly lifetime = new AbortController()
  private readonly browse: DirectoryPickerBrowseCapability = Object.freeze({
    kind: 'browse',
    list: (path?: string, signal?: AbortSignal) => this.list(path, signal),
    createDirectory: (path: string, name: string) => this.createDirectory(path, name),
  })

  constructor(ctx: Context, private readonly execution: Execution,
    private readonly requests: AsyncLocalStorage<RemoteInvocation>) {
    super(ctx)
    ctx.effect(() => () => this.lifetime.abort(), 'account directory picker lifetime')
  }

  capability(): DirectoryPickerBrowseCapability { return this.browse }

  private async list(path?: string, signal?: AbortSignal) {
    const unreadable = () => new DirectoryPickerError('directory-unreadable', path ?? '', 'Cannot list the account directory')
    return this.withScope(unreadable, signal, async (scope, permit, cancellation) => {
      const { fs, root, target, canonical } = await this.resolve(scope, path ?? scope.home, cancellation, unreadable)
      permit()
      const children = await fs.listDir(target, cancellation)
      const entries: DirectoryEntry[] = []
      for (const child of children) {
        if (child.type !== 'directory' || !childName(child.name)) continue
        const childPath = fs.processPath(child.target)
        if (!inside(scope.home, childPath) || !fs.contains(root, child.target)) continue
        entries.push({ name: child.name, path: posix.join(canonical, child.name), hidden: child.name.startsWith('.') })
      }
      entries.sort((a, b) => a.name.localeCompare(b.name))
      return {
        path: canonical, home: scope.home, crumbs: crumbsOf(scope.home, canonical),
        entries: entries.slice(0, maxEntries), truncated: entries.length > maxEntries,
      }
    })
  }

  private async createDirectory(path: string, name: string): Promise<string> {
    const failed = () => new DirectoryPickerError('directory-create-failed', path, 'Cannot create the account directory')
    if (!childName(name)) throw failed()
    return this.withScope(failed, undefined, async (scope, permit, cancellation) => {
      const { canonical: directory } = await this.resolve(scope, path, cancellation, failed)
      const child = posix.join(directory, name)
      permit()
      const result = await providerForScope(scope, 'subprocess').spawn({
        argv: ['/bin/sh', '-c', makeChild, 'dsh-account-directory', scope.home, directory, name],
        cwd: '/', signal: cancellation, graceMs: 1000,
        stdio: { stdin: 'ignore', stdout: { maxBytes: 1024 }, stderr: { maxBytes: 4096 } },
      }).done
      permit()
      if (result.exitCode === 21) throw new DirectoryPickerError('directory-exists', child, 'The directory entry already exists')
      if (result.exitCode !== 0) throw failed()
      const { canonical } = await this.resolve(scope, child, cancellation, failed)
      if (canonical !== child) throw failed()
      return canonical
    })
  }

  private async resolve(scope: SshExecutionScope, path: string, signal: AbortSignal, failure: () => DirectoryPickerError) {
    const normalized = posix.normalize(path).replace(/\/+$/u, '')
    if (!inside(scope.home, path) || !inside(scope.home, normalized)) throw failure()
    const fs = providerForScope(scope, 'fs')
    const root = await fs.resolve(scope.home, { signal })
    const target = await fs.resolve(path, { signal })
    const canonical = fs.processPath(target)
    if (fs.processPath(root) !== scope.home || !inside(scope.home, canonical) || canonical !== posix.normalize(canonical)
      || !fs.contains(root, target) || (await fs.stat(target, signal))?.type !== 'directory') throw failure()
    return { fs, root, target, canonical }
  }

  private async withScope<T>(failure: () => DirectoryPickerError, signal: AbortSignal | undefined,
    use: (scope: SshExecutionScope, permit: () => void, cancellation: AbortSignal) => Promise<T>): Promise<T> {
    const invocation = this.requests.getStore()
    if (invocation === undefined || String(invocation.peer.principal.kind) !== 'dshAccount') throw failure()
    const { peer } = invocation
    const identity = () => (this.ctx.get('userAuth') as AccountAuthority | undefined)?.identityOf(peer)?.user.id
    const accountId = identity()
    if (accountId === undefined) throw failure()
    const cancellation = AbortSignal.any([this.lifetime.signal, invocation.signal, peer.signal,
      ...(signal === undefined ? [] : [signal]), AbortSignal.timeout(20_000)])
    const permit = () => {
      cancellation.throwIfAborted()
      if (identity() !== accountId) throw failure()
    }
    let scope: SshExecutionScope | undefined
    try {
      permit()
      scope = await this.execution.openScope(accountId, cancellation)
      permit()
      const value = await use(scope, permit, cancellation)
      permit()
      return value
    } catch (error) {
      cancellation.throwIfAborted()
      throw error instanceof DirectoryPickerError ? error : failure()
    } finally {
      await scope?.dispose()
    }
  }
}

/** Preserve the generated Remote contract and stock browse error projection. */
class AccountDirectoryPickerController extends DirectoryPickerController {
  constructor(ctx: Context, private readonly requests: AsyncLocalStorage<RemoteInvocation>) { super(ctx) }

  override list(path: string | undefined, signal: AbortSignal) {
    return this.withRequest('list', () => super.list(path, signal))
  }

  override createDirectory(path: string, name: string) {
    return this.withRequest('createDirectory', () => super.createDirectory(path, name))
  }

  private async withRequest<T>(method: 'list' | 'createDirectory', run: () => Promise<T>): Promise<T> {
    const invocation = this.ctx.invocation
    if (invocation === undefined || String(invocation.peer.principal.kind) !== 'dshAccount' || invocation.peer.signal.aborted) {
      throw new RemoteError('remote-access/denied', 'Directory picking requires an authenticated account', {
        action: 'directoryPicker/' + method, reason: 'account-required',
      })
    }
    try { return await this.requests.run(invocation, run) }
    catch (error) {
      // Separately resolved published peer graphs can hold two copies of DirectoryPickerError.
      if (error instanceof Error && 'code' in error && error.code === 'gateway/internal' && error.cause instanceof DirectoryPickerError) {
        const cause = error.cause
        throw new RemoteError(browseFailure[cause.code], cause.message, { path: cause.path }, { cause })
      }
      throw error
    }
  }
}

/** Mount beside the WorkspaceController in a separate picker scope. */
export async function mountAccountDirectoryPicker(ctx: Context, execution: Execution): Promise<void> {
  if (execution.version !== 1 || typeof execution.openScope !== 'function') throw new Error('The account SSH execution service is unavailable')
  if (ctx.get('directoryPickerController') !== undefined) throw new Error('Isolate the stock DirectoryPickerController before mounting account picking')
  const requests = new AsyncLocalStorage<RemoteInvocation>()
  const fiber = ctx.isolate('directoryPicker').plugin({
    inject: ['userAuth'],
    apply(active) {
      new AccountDirectoryPicker(active, execution, requests)
      new AccountDirectoryPickerController(active, requests)
    },
  })
  try { await fiber.await() }
  catch (error) { await fiber.dispose(); throw error }
}
