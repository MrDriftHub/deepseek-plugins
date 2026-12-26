// Short-lived commands use the system interpreter and POSIX files only.
// Payload bytes are on stdin. Paths, versions, and sizes are separate arguments.
export const python = ['/usr/bin/python3', '-I', '-B', '-c']
// Every caller supplies separate SSH arguments. Pin each component before
// descending, including the account home, and never reopen a checked pathname.
export const directories = `
import os, sys, stat
def checked_name(part):
    if part in ('', '.', '..') or '/' in part: raise FileNotFoundError()
    return part
def pinned(fd, path):
    if os.readlink('/proc/self/fd/'+str(fd)) != path: raise FileNotFoundError()
def child(fd, name, create=False):
    checked_name(name)
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    try: return os.open(name, flags, dir_fd=fd)
    except FileNotFoundError:
        if not create: raise
    try: os.mkdir(name, 0o700, dir_fd=fd)
    except FileExistsError: pass
    return os.open(name, flags, dir_fd=fd)
def open_directory(path, create=False):
    if path == '/': return os.open('/', os.O_RDONLY | os.O_DIRECTORY)
    if not path.startswith('/'): raise FileNotFoundError()
    fd = os.open('/', os.O_RDONLY | os.O_DIRECTORY)
    for part in path[1:].split('/'):
        nxt = child(fd, part, create)
        os.close(fd)
        fd = nxt
    pinned(fd, path)
    return fd
`

const header = [
  'import os, sys, json, stat',
  'def info(p, parent=None):',
  '    try: s = os.lstat(p, dir_fd=parent)',
  '    except FileNotFoundError: return None',
  '    m = s.st_mode',
  '    kind = "file" if stat.S_ISREG(m) else "directory" if stat.S_ISDIR(m) else "symlink" if stat.S_ISLNK(m) else "other"',
  '    return dict(type=kind, size=s.st_size, version=f"{s.st_dev}-{s.st_ino}-{s.st_ctime_ns}-{s.st_mtime_ns}-{s.st_size}")',
  'def canonical(p):',
  '    if os.path.realpath(p) != p: sys.exit(73)',
  '    return p',
  'path = sys.argv[1]',
]

function command(...lines: string[]) {
  return [...header, 'try:', ...lines.map(line => '    ' + line),
    'except FileNotFoundError: sys.exit(70)',
    'except NotADirectoryError: sys.exit(71)',
    'except PermissionError: sys.exit(72)',
    'except IsADirectoryError: sys.exit(75)',
  ].join('\n')
}

export const releaseOffice = directories + command(
  'import re, fcntl',
  'home, version = sys.argv[2:]',
  'parent, name = os.path.split(path)',
  'if not path.startswith(home + "/") or not re.fullmatch(r"[.]dsh-office-[0-9a-f-]{36}[.][a-z0-9]+", name): sys.exit(72)',
  'fd = open_directory(parent)',
  'fcntl.flock(fd, fcntl.LOCK_EX)',
  'pinned(fd, parent)',
  'entry = info(name, fd)',
  'if entry and entry["type"] == "file" and entry["version"] == version: os.unlink(name, dir_fd=fd)',
)

export const ensureRoot = command(
  'if not os.path.exists(path):',
  '    parent = os.path.dirname(path)',
  '    fd = os.open(parent,os.O_DIRECTORY|os.O_NOFOLLOW)',
  '    if os.readlink("/proc/self/fd/"+str(fd)) != parent: sys.exit(73)',
  '    try: os.mkdir(os.path.basename(path),0o700,dir_fd=fd)',
  '    except FileExistsError: pass',
)
// Pin before looking up the final component. O_PATH also works in directories
// with search permission only (e.g. a shared document's parent).
const lookup = directories + `
def lookup(path):
    parent, name = os.path.split(path)
    fd = os.open(parent, os.O_PATH | os.O_DIRECTORY | os.O_NOFOLLOW)
    pinned(fd, parent)
    return fd, name or '.'
`
export const metadata = lookup + command(
  'try: fd, name = lookup(path)',
  'except FileNotFoundError: print("null")',
  'else: print(json.dumps(info(name, fd)))',
)
export const listing = command(
  'rows = []',
  'for name in sorted(os.listdir(canonical(path))):',
  '    p = os.path.realpath(os.path.join(path, name))',
  '    rows.append(dict(name=name, path=p, **(info(p) or dict(type="other"))))',
  'print(json.dumps(rows))',
)

export const read = lookup + command(
  'parent, name = lookup(path)',
  's = info(name, parent)',
  'if not s: sys.exit(70)',
  'if s["type"] == "symlink": sys.exit(73)',
  'if s["type"] != "file": sys.exit(75)',
  'start, length = map(int,sys.argv[2:4])',
  'fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)',
  'pinned(fd, path)',
  'opened = os.fstat(fd)',
  'if not stat.S_ISREG(opened.st_mode): sys.exit(75)',
  'if sys.argv[4] == "whole" and opened.st_size > length: sys.exit(74)',
  'with os.fdopen(fd,"rb") as stream:',
  '    stream.seek(start)',
  '    while length > 0:',
  '        chunk = stream.read(min(length,131072))',
  '        if not chunk: break',
  '        sys.stdout.buffer.write(chunk)',
  '        length -= len(chunk)',
)

// Directory locks serialize compare-and-replace across independent SSH sessions.
// Pin directories and use relative names so neither links nor renames redirect a write.
export const publish = directories + command(
  'import fcntl, secrets, hashlib',
  'guard, length, source, source_version, expected_hash = sys.argv[2:]',
  'dirs = {}',
  'for directory in sorted({os.path.dirname(p) for p in (path,source) if p}):',
  '    fd = open_directory(directory, length != "delete" and directory == os.path.dirname(path))',
  '    fcntl.flock(fd,fcntl.LOCK_EX)',
  '    if os.readlink("/proc/self/fd/"+str(fd)) != directory: sys.exit(73)',
  '    dirs[directory] = "/proc/self/fd/"+str(fd)+"/"',
  'def check(p,v):',
  '    name = dirs[os.path.dirname(p)]+os.path.basename(p)',
  '    old = info(name)',
  '    if old and old["type"] != "file": sys.exit(75)',
  '    if v == "absent" and old: sys.exit(76)',
  '    if v not in ("absent","any") and (not old or v != old["version"]): sys.exit(73)',
  '    return name,old',
  'if source: src,_ = check(source,source_version)',
  'dest,old = check(path,guard)',
  'if length == "delete":',
  '    os.unlink(dest)',
  '    print("{}")',
  'else:',
  '    tmp = dirs[os.path.dirname(path)]+".write-"+secrets.token_hex(12)',
  '    os.umask(0)',
  '    mode = os.stat(dest,follow_symlinks=False).st_mode & 0o777 if old else 0o600',
  '    out = os.open(tmp,os.O_WRONLY|os.O_CREAT|os.O_EXCL,mode)',
  '    try:',
  '        with os.fdopen(out,"wb") as stream:',
  '            n = int(length)',
  '            identity = os.fstat(out)',
  '            digest = hashlib.sha256()',
  '            while n:',
  '                chunk = sys.stdin.buffer.read(min(n,131072))',
  '                if not chunk: sys.exit(77)',
  '                stream.write(chunk)',
  '                digest.update(chunk)',
  '                n -= len(chunk)',
  '        if digest.hexdigest() != expected_hash: sys.exit(77)',
  '        if not os.path.samestat(identity, os.lstat(tmp)): sys.exit(73)',
  '        if os.readlink(dirs[os.path.dirname(path)].rstrip("/")) != os.path.dirname(path): sys.exit(73)',
  '        check(path,guard)',
  '        if source: check(source,source_version)',
  '        if guard == "absent": os.link(tmp,dest)',
  '        else: os.replace(tmp,dest)',
  '    except FileExistsError: sys.exit(76)',
  '    finally:',
  '        try: os.unlink(tmp)',
  '        except FileNotFoundError: pass',
  '    result = dict(operation="update" if old else "create", version=info(dest)["version"])',
  '    if source:',
  '        try: os.unlink(src)',
  '        except OSError as e: result["sourceFailure"] = str(e)',
  '    print(json.dumps(result))',
)
