import { workspaceSearchSpec } from './workspace-file-search.js'
import { directories, python, releaseOffice } from './file-commands.js'

// Object identity, not a forgeable executable name or marker argument.
const issued = new WeakMap<readonly string[], { home: string | undefined; cwd: string }>()
export function fileOperation(argv: string[], home: string | undefined, cwd = '/') {
  issued.set(argv, { home, cwd })
  Object.freeze(argv)
  return argv
}
export function isFileOperation(argv: readonly string[], home: string | undefined, cwd: string) {
  const grant = issued.get(argv)
  return grant !== undefined && grant.home === home && grant.cwd === cwd
}

const readFile = directories + `
import errno
try:
    home, path, start, length = sys.argv[1:]
    root = open_directory(home)
    parent = root
    parts = path.split('/')
    for name in parts[:-1]:
        nxt = child(parent, name)
        if parent != root: os.close(parent)
        parent = nxt
    fd = os.open(checked_name(parts[-1]), os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
    pinned(root, home)
    pinned(fd, home+'/'+path)
    before = os.fstat(fd)
    if not stat.S_ISREG(before.st_mode) or before.st_size > 2**53-1: sys.exit(20)
    cursor = int(start)
    end = before.st_size if length == 'all' else min(before.st_size, cursor+int(length))
    while cursor < end:
        data = os.pread(fd, min(65536, end-cursor), cursor)
        if not data: sys.exit(21)
        sys.stdout.buffer.write(data)
        cursor += len(data)
    after = os.fstat(fd)
    if (before.st_size, before.st_mtime_ns, before.st_ctime_ns) != (after.st_size, after.st_mtime_ns, after.st_ctime_ns):
        sys.exit(21)
    pinned(root, home)
    pinned(fd, home+'/'+path)
except OSError as e:
    sys.exit(20 if isinstance(e, FileNotFoundError) or e.errno in (errno.ELOOP, errno.ENOTDIR, errno.EACCES, errno.EPERM) else 21)
`

/** The execution machine receives only validated files and a target derived from its account scope. */
// Only descriptor-relative operations below the authenticated home. A rename
// publishes the entire verified tree; an interrupted uninstall can be resumed.
const skillFiles = String.raw`
import base64, fcntl, os, re, secrets, shutil, stat, sys, json
home, name, action = sys.argv[1:]
if os.getcwd() != home or not re.fullmatch('[a-z0-9]+(-[a-z0-9]+)*', name) or len(name) > 128: sys.exit(21)
if action not in ('install', 'enable', 'disable', 'uninstall'): sys.exit(21)
uid = os.getuid()
flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
active = 'skills'
disabled = 'skill-marketplace-disabled'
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

const makeChild = [
  'case "$3" in ""|"."|".."|*/*) exit 20 ;; esac',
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

/** Translate checked workspace operations into commands for this Linux account. */
export const operations = Object.freeze({
  skill: (home: string, name: string, action: 'install' | 'enable' | 'disable' | 'uninstall') =>
    fileOperation([...python, skillFiles, home, name, action], home, home),
  releaseOffice: (home: string, file: string, version: string) => fileOperation([...python, releaseOffice, file, home, version], home),
  read: (home: string, path: string, start: string, length: string) => fileOperation([...python, readFile, home, path, start, length], home),
  createChild: (home: string, directory: string, name: string) =>
    fileOperation(['/bin/sh', '-c', makeChild, 'dsh-account-directory', home, directory, name], home),
  search(...args: Parameters<typeof workspaceSearchSpec>) {
    const spec = workspaceSearchSpec(...args)
    const home = args[1].cwd.match(/^\/(?:root|home\/[a-z0-9][a-z0-9_.-]{2,63})(?=\/|$)/)?.[0]
    if (!home || args[1].cwd.split('/').includes('..')) throw new Error('Invalid SSH search directory')
    if (args[0].kind === 'ripgrep') {
      const flags = new Set(['--files', '--no-config', '--sort=path', '--null', '--path-separator=/', '--hidden', '--no-ignore'])
      if (spec.argv[0] !== '/usr/bin/rg' || !spec.argv.includes('--files') ||
        spec.argv.slice(1).some(arg => !flags.has(arg) && !arg.startsWith('--glob=!'))) throw new Error('Invalid SSH search request')
    }
    return { ...spec, argv: fileOperation([...spec.argv], home, spec.cwd) }
  },
})
