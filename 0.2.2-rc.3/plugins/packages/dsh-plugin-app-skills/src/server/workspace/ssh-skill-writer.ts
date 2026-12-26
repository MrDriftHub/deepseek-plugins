import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-subprocess'
import type { ArchiveFile } from '../packages/archive.js'
import { activeDirectory, disabledDirectory, installedSkillDirectory } from './skill-paths.js'
import { MarketError } from '../../contracts/market.js'

interface WorkspaceExecution {
  openScope(accountId: string, signal: AbortSignal): Promise<{
    readonly accountId: string
    readonly context: { get(name: 'subprocess'): Context['subprocess'] | undefined }
    readonly home: string
    dispose(): Promise<void>
  }>
}

type Change = 'enable' | 'disable' | 'uninstall'
export interface SkillWriter {
  readonly home: string
  install(name: string, files: readonly ArchiveFile[]): Promise<void>
  change(action: Change, name: string, files: readonly ArchiveFile[]): Promise<void>
}

function execution(ctx: Context): WorkspaceExecution | undefined {
  const value = ctx.get('platform.workspaceExecution') as WorkspaceExecution | undefined
  if (typeof value?.openScope === 'function') return value
}

export function hasSkillWriter(ctx: Context): boolean {
  return execution(ctx) !== undefined
}

// Keep the execution context inside the atomic file transaction adapter.
export async function withSkillWriter<T>(ctx: Context, accountId: string, signal: AbortSignal, run: (writer: SkillWriter) => Promise<T>): Promise<T> {
  const executor = execution(ctx)
  if (!executor) throw new MarketError('WORKSPACE_NOT_READY', 503)
  const scope = await executor.openScope(accountId, signal)
  try {
    signal.throwIfAborted()
    if (scope.accountId !== accountId) throw new MarketError('WORKSPACE_NOT_READY', 503)
    const subprocess = scope.context.get('subprocess')
    if (typeof subprocess?.spawn !== 'function') throw new MarketError('MARKET_UNAVAILABLE', 503)
    const home = scope.home
    return await run({
      home,
      install: (name, files) => updateSkillFiles(subprocess, home, name, files, signal),
      change: (action, name, files) => updateSkillFiles(subprocess, home, name, files, signal, action),
    })
  } finally { await scope.dispose() }
}

/** The execution machine receives only validated files and a target derived from its account scope. */
// Only descriptor-relative operations below the authenticated home. A rename
// publishes the entire verified tree; an interrupted uninstall can be resumed.
const program = String.raw`
import base64, fcntl, os, re, secrets, shutil, stat, sys, json
home, name, action = sys.argv[1:]
if os.getcwd() != home or not re.fullmatch('[a-z0-9]+(-[a-z0-9]+)*', name) or len(name) > 128: sys.exit(21)
if action not in ('install', 'enable', 'disable', 'uninstall'): sys.exit(21)
uid = os.getuid()
flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
active = '${activeDirectory}'
disabled = '${disabledDirectory}'
retiring = 'skill-marketplace-uninstalling'

def folder(fd, part, create=False):
    if create:
        try: os.mkdir(part, 0o700, dir_fd=fd)
        except FileExistsError: pass
    try: child = os.open(part, flags, dir_fd=fd)
    except FileNotFoundError: return None
    except (NotADirectoryError, PermissionError): sys.exit(21)
    if os.fstat(child).st_uid != uid: sys.exit(21)
    return child

def exists(fd, entry):
    if fd is None: return False
    try: os.stat(entry, dir_fd=fd, follow_symlinks=False)
    except FileNotFoundError: return False
    return True

files = {}
parents = set()
for item in json.load(sys.stdin):
    path = item['path']
    parts = path.split('/')
    if path in files or any(p in ('', '.', '..') for p in parts): sys.exit(21)
    for i in range(1,len(parts)): parents.add('/'.join(parts[:i]))
    files[path] = (base64.b64decode(item['bytes'], validate=True), item['mode'] & 0o755)
if 'SKILL.md' not in files or parents.intersection(files): sys.exit(21)

def verify(parent, pending=False):
    remaining = set(files)
    def visit(fd, prefix):
        for leaf in os.listdir(fd):
            key = prefix+leaf
            if key in parents:
                nested = folder(fd, leaf)
                try: visit(nested, key+'/')
                finally: os.close(nested)
                continue
            if key not in remaining: sys.exit(22)
            original = os.stat(leaf, dir_fd=fd, follow_symlinks=False)
            if not stat.S_ISREG(original.st_mode) or original.st_uid != uid or original.st_nlink != 1: sys.exit(22)
            if action != 'uninstall' or key == 'SKILL.md':
                data = files[key][0]
                if original.st_size != len(data): sys.exit(22)
                with os.fdopen(os.open(leaf, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd), 'rb') as stream:
                    if not os.path.samestat(original, os.fstat(stream.fileno())) or stream.read(len(data)+1) != data: sys.exit(22)
            remaining.remove(key)
    try: root = os.open(name, flags, dir_fd=parent)
    except OSError: sys.exit(22)
    info = os.fstat(root)
    if info.st_uid != uid: sys.exit(22)
    visit(root, '')
    if not pending and ('SKILL.md' in remaining or (action != 'uninstall' and remaining)): sys.exit(22)
    if not os.path.samestat(info, os.stat(name, dir_fd=parent, follow_symlinks=False)): sys.exit(22)

def install(parent):
    if exists(parent,name):
        verify(parent)
        return
    tmp = '.skill-market-'+secrets.token_hex(16)
    os.mkdir(tmp, 0o700, dir_fd=base)
    try:
        staging = folder(base, tmp)
        for path, (data, mode) in files.items():
            parts = path.split('/')
            fd = os.dup(staging)
            for part in parts[:-1]:
                child = folder(fd, part, True)
                os.close(fd)
                fd = child
            with os.fdopen(os.open(parts[-1], os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, mode, dir_fd=fd), 'wb') as stream:
                stream.write(data)
            os.close(fd)
        if exists(parent,name): verify(parent)
        else: os.rename(tmp, name, src_dir_fd=base, dst_dir_fd=parent)
    finally:
        if exists(base,tmp): shutil.rmtree(tmp, dir_fd=base)

base = folder(os.open(home, flags), '.dsh', True)
fcntl.flock(base, fcntl.LOCK_EX)
locations = {part: folder(base, part) for part in (active, disabled, retiring)}
found = [part for part, fd in locations.items() if exists(fd,name)]
if len(found) > 1: sys.exit(22)
current = found[0] if found else None
if action in ('enable','install') and exists(locations[active],name+'.md'): sys.exit(22)
if action == 'install':
    if current in (disabled,retiring): sys.exit(22)
    install(folder(base,active,True))
elif action == 'uninstall':
    if current:
        verify(locations[current],pending=current == retiring)
        retired = folder(base,retiring,True)
        if current != retiring: os.rename(name,name,src_dir_fd=locations[current],dst_dir_fd=retired)
        shutil.rmtree(name,dir_fd=retired)
else:
    if current == retiring: sys.exit(22)
    if not current: sys.exit(23)
    verify(locations[current])
    target = active if action == 'enable' else disabled
    if current != target: os.rename(name,name,src_dir_fd=locations[current],dst_dir_fd=folder(base,target,True))
`

async function updateSkillFiles(
  subprocess: Context['subprocess'], home: string, name: string,
  files: readonly ArchiveFile[], signal: AbortSignal, action?: Change,
): Promise<void> {
  signal.throwIfAborted()
  installedSkillDirectory(home, name, true)
  const data = JSON.stringify(files.map(file => ({ path: file.path, mode: file.mode, bytes: Buffer.from(file.bytes).toString('base64') })))
  const result = await subprocess.spawn({
    argv: ['/usr/bin/python3', '-I', '-B', '-c', program, home, name, action ?? 'install'], cwd: home, signal, graceMs: 1000,
    stdio: { stdin: { data }, stdout: { maxBytes: 1024 }, stderr: { maxBytes: 1024 } },
  }).done
  signal.throwIfAborted()
  if (result.exitCode === 22) throw new MarketError(action === undefined ? 'INSTALL_CONFLICT' : 'INSTALLATION_CONFLICT', 409)
  if (result.exitCode === 23) throw new MarketError('INSTALLATION_MISSING', 409)
  if (result.exitCode !== 0) throw new MarketError('MARKET_UNAVAILABLE', 503)
}
