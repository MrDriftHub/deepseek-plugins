import { posix } from 'node:path'
import { FsError, type FileSystem, type FsTarget } from '@deepseek-ai/dsh-fs'
import { directories, python } from '../commands/file-commands.js'
import { createSessionFiles } from './session-files.js'
import { assertAccountUsername } from '../account/policy.js'
import { fileOperation } from '../commands/operations.js'
import { providerForScope, type SshExecutionScope } from '../scope.js'
import type { WorkspaceExecution } from '../workspace-execution.js'

const sharedRoot = '/home/.rag'

type Files = Pick<FileSystem, 'resolve' | 'processPath' | 'contains' | 'lstat' | 'stat' | 'readBytes' | 'writeBytes' | 'deleteFile'>
interface FileAccess {
  readonly fs: Files
  readonly signal: AbortSignal
}
interface AccountAccess extends FileAccess {
  readonly sessionFiles: ReturnType<typeof createSessionFiles>
  readonly home: string
  readonly workspace: string
}
interface SharedAccess extends FileAccess {
  readonly root: string
  publishReadable(path: string): Promise<void>
}

function deny(): never {
  throw new FsError('Path or operation outside the account file scope', 'FS_PERMISSION_DENIED')
}

function confined(root: string, path: string) {
  if (typeof path !== 'string' || /[\\\p{Cc}]/u.test(path) || posix.resolve('/', path) !== path
    || (path !== root && !path.startsWith(root + '/'))) deny()
  return path
}

// Only targets issued to this callback are usable. The backing Cordis service,
// its context and the SSH transport never leave the account scope.
function filesFor(fs: FileSystem, root: string, signal: AbortSignal): Files {
  const issued = new WeakSet<FsTarget>()
  const active = (requested?: AbortSignal) => {
    const bound = requested && requested !== signal ? AbortSignal.any([signal, requested]) : signal
    bound.throwIfAborted()
    return bound
  }
  function processPath(target: FsTarget) {
    signal.throwIfAborted()
    if (!issued.has(target)) deny()
    return confined(root, fs.processPath(target))
  }
  function policyFor(target: FsTarget, policy: Parameters<Files['writeBytes']>[4]) {
    const path = processPath(target)
    if (policy?.mode !== 'workspace-write' || policy.additionalWritableRoots?.length) deny()
    const workspaceRoot = confined(root, policy.workspaceRoot)
    if (!path.startsWith(workspaceRoot + '/')) deny()
    return { mode: 'workspace-write' as const, workspaceRoot }
  }
  const files: Files = {
    async resolve(path, options) {
      if (options?.cwd !== undefined) deny()
      const bound = active(options?.signal)
      const target = await fs.resolve(confined(root, path), { signal: bound })
      bound.throwIfAborted()
      if (fs.processPath(target) !== path) deny()
      issued.add(target)
      return target
    },
    processPath,
    contains(parent, child) {
      processPath(parent)
      processPath(child)
      return fs.contains(parent, child)
    },
    async lstat(path, options, requested) {
      if (options?.cwd !== undefined) deny()
      return fs.lstat(confined(root, path), undefined, active(requested))
    },
    async stat(target, requested) {
      processPath(target)
      return fs.stat(target, active(requested))
    },
    async readBytes(target, requested, limit) {
      processPath(target)
      return fs.readBytes(target, active(requested), limit)
    },
    async writeBytes(target, data, expected, requested, policy) {
      return fs.writeBytes(target, data, expected, active(requested), policyFor(target, policy))
    },
    async deleteFile(target, expected, requested, policy) {
      return fs.deleteFile(target, expected, active(requested), policyFor(target, policy))
    },
  }
  return Object.freeze(files)
}

// Existing directories must already be private. Never take over an unsafe tree.
export const preparePrivate = directories + `
home, relative = sys.argv[1:]
fd = open_directory(home)
path = home
for name in [''] + relative.split('/'):
    if name:
        nxt = child(fd, name, True)
        os.close(fd)
        fd = nxt
        path += '/' + name
    pinned(fd, path)
    s = os.fstat(fd)
    if s.st_uid != os.geteuid() or stat.S_IMODE(s.st_mode) != 0o700: sys.exit(20)
`

// Native writes create 0700 parents. Grant traversal without directory listing
// only after checking every directory and opening the single regular file.
const publishShared = directories + `
root, path = sys.argv[1:]
if os.geteuid() != 0 or not path.startswith(root + '/'): sys.exit(20)
parent = os.path.dirname(root)
fd = open_directory(parent)
s = os.fstat(fd)
if s.st_uid != 0 or s.st_mode & 0o022: sys.exit(20)
parts = path[len(parent)+1:].split('/')
parents = []
for name in parts[:-1]:
    fd = child(fd, name)
    parent += '/' + name
    pinned(fd, parent)
    s = os.fstat(fd)
    if s.st_uid != 0 or s.st_mode & 0o022: sys.exit(20)
    parents.append((fd, parent, stat.S_IMODE(s.st_mode)))
file = os.open(checked_name(parts[-1]), os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd)
pinned(file, path)
s = os.fstat(file)
if not stat.S_ISREG(s.st_mode) or s.st_uid != 0 or s.st_nlink != 1: sys.exit(20)
for fd, directory, mode in parents:
    pinned(fd, directory)
    if mode & 0o011 != 0o011: os.fchmod(fd, mode | 0o011)
pinned(file, path)
os.fchmod(file, 0o644)
`

async function run(scope: SshExecutionScope, signal: AbortSignal, command: string, ...args: string[]) {
  signal.throwIfAborted()
  const result = await providerForScope(scope, 'subprocess').spawn({
    argv: fileOperation([...python, command, ...args], scope.home), cwd: '/', signal, graceMs: 1000,
    stdio: { stdin: 'ignore', stdout: { maxBytes: 1024 }, stderr: { maxBytes: 1024 } },
  }).done
  signal.throwIfAborted()
  if (result.exitCode !== 0) deny()
}

export interface SessionReadAccess {
  readonly home: string
  readonly signal: AbortSignal
  readonly sessionFiles: Pick<AccountAccess['sessionFiles'], 'read' | 'verifyMany'>
}

/** Borrow only the two read operations. Disposal of the grant never closes the Agent's connection. */
export async function withSessionReads<T>(scope: SshExecutionScope, login: string, signal: AbortSignal,
  work: (access: SessionReadAccess) => Promise<T>): Promise<T> {
  const lifetime = new AbortController()
  const active = AbortSignal.any([lifetime.signal, signal, ...scope.connectionSignal ? [scope.connectionSignal] : []])
  try {
    active.throwIfAborted()
    if (!scope.home.startsWith('/home/') || login === 'root') deny()
    const { read, verifyMany } = createSessionFiles(scope, active, confined, login)
    const result = await work(Object.freeze({ home: scope.home, signal: active, sessionFiles: Object.freeze({ read, verifyMany }) }))
    active.throwIfAborted()
    return result
  } finally { lifetime.abort() }
}

export function createAccountFiles(execution: Pick<WorkspaceExecution, 'openScope'>, deploymentAdministratorId: string,
  openShared: () => Promise<SshExecutionScope>) {
  async function use<T>(id: string, signal: AbortSignal | undefined,
    work: (scope: SshExecutionScope, active: AbortSignal) => Promise<T>, shared = false) {
    signal?.throwIfAborted()
    const lifetime = new AbortController()
    const scope = shared ? await openShared() : await execution.openScope(id, signal)
    try {
      const active = AbortSignal.any([lifetime.signal, ...signal ? [signal] : [],
        ...scope.connectionSignal ? [scope.connectionSignal] : []])
      active.throwIfAborted()
      if (scope.accountId !== id) deny()
      const { home, workspace } = scope
      if (shared) {
        if (id !== deploymentAdministratorId || home !== '/root') deny()
      } else {
        const name = assertAccountUsername(posix.basename(home))
        if (home !== '/home/' + name || name === 'root') deny()
      }
      confined(home, workspace)
      const result = await work(scope, active)
      active.throwIfAborted()
      return result
    } finally {
      lifetime.abort()
      await scope.dispose()
    }
  }
  return Object.freeze({
    withFiles<T>(id: string, signal: AbortSignal | undefined, work: (access: AccountAccess) => Promise<T>) {
      return use(id, signal, (scope, active) => work({
        home: scope.home, workspace: scope.workspace, signal: active,
        fs: filesFor(providerForScope(scope, 'fs'), scope.home, active),
        sessionFiles: createSessionFiles(scope, active, confined),
      }))
    },
    async ensurePrivateDirectory(id: string, relativePath: string, signal?: AbortSignal) {
      if (typeof relativePath !== 'string' || !relativePath || posix.isAbsolute(relativePath)) deny()
      return use(id, signal, async (scope, active) => {
        const path = confined(scope.home, scope.home + '/' + relativePath)
        await run(scope, active, preparePrivate, scope.home, relativePath)
        return path
      })
    },
    withSharedFiles<T>(signal: AbortSignal | undefined, work: (access: SharedAccess) => Promise<T>) {
      return use(deploymentAdministratorId, signal, (scope, active) => work({
        root: sharedRoot, signal: active,
        fs: filesFor(providerForScope(scope, 'fs'), sharedRoot, active),
        async publishReadable(path) {
          if (path === sharedRoot) deny()
          await run(scope, active, publishShared, sharedRoot, confined(sharedRoot, path))
        },
      }), true)
    },
  })
}
