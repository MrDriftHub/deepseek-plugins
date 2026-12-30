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
]

function command(...lines: string[]) {
  return [...header, 'path = sys.argv[1]', 'try:', ...lines.map(line => '    ' + line),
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

// Pin before looking up the final component. O_PATH also works in directories
// with search permission only (e.g. a shared document's parent).
const lookup = directories + `
def lookup(path):
    parent, name = os.path.split(path)
    fd = os.open(parent, os.O_PATH | os.O_DIRECTORY | os.O_NOFOLLOW)
    try: pinned(fd, parent)
    except OSError:
        os.close(fd)
        raise
    return fd, name or '.'
`
// Reuse only the interpreter. Each line is one metadata lookup, with no
// operation selector, retained directory handle, or cached filesystem result.
export const metadata = lookup + header.join('\n') + `
def inspect(path):
    # A missing ancestor is safe for lexical resolution only when the first
    # missing component is genuinely absent under a pinned canonical parent.
    candidate = path
    while True:
        try: fd, name = lookup(candidate)
        except FileNotFoundError:
            if candidate == '/': raise
            candidate = os.path.dirname(candidate)
            continue
        break
    try:
        item = info(name, fd)
        return (item if candidate == path else None), item is None
    finally: os.close(fd)
for line in sys.stdin.buffer:
    sequence, path = json.loads(line)
    if not path.startswith('/') or path.startswith('//') or os.path.normpath(path) != path: sys.exit(72)
    code, item, absent = 0, None, False
    try: item, absent = inspect(path)
    except FileNotFoundError: pass
    except NotADirectoryError: code = 71
    except PermissionError: code = 72
    except OSError: code = 1
    print(json.dumps([sequence, code, item, absent]))
`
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
  'if path.startswith("/tmp/") and (opened.st_uid != os.geteuid() or opened.st_nlink != 1): sys.exit(72)',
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
export const publish = directories + command(...String.raw`
import fcntl, secrets, hashlib, pwd
guard, length, source, source_version, expected_hash, home, grants = sys.argv[2:]
roots = json.loads(grants)
uid, gid = os.geteuid(), os.getegid()
login = pwd.getpwuid(uid)
account = open_directory(home)
s = os.fstat(account)
if (login.pw_dir, login.pw_gid, s.st_uid, s.st_gid, stat.S_IMODE(s.st_mode)) != (home, gid, uid, gid, 0o700):
    sys.exit(78)
if (home == "/root") != (uid == 0): sys.exit(78)
def within(p, base):
    return p == base or p.startswith(base + "/")
def valid(p):
    return p.startswith("/") and not p.startswith("//") and os.path.normpath(p) == p and not any(c in p for c in "\0\r\n")
def grant(p):
    if not valid(p): sys.exit(78)
    options = [r for r in roots if p.startswith(r + "/")]
    if not options: sys.exit(78)
    return max(options, key=len)
destination = grant(path)
origin = grant(source) if source else None
if source and (path == source or length == "delete" or not source_version): sys.exit(78)

def descend(fd, base, directory, create):
    fd = os.dup(fd)
    if directory != base:
        for part in directory[len(base)+1:].split("/"):
            pinned(fd, base)
            nxt = child(fd, part, create)
            os.close(fd)
            fd = nxt
            base += "/" + part
            s = os.fstat(fd)
            if s.st_uid != uid or (not within(base, home) and s.st_mode & 0o022): sys.exit(78)
    pinned(fd, directory)
    return fd

# Validate every additional grant before creating anything. Only the primary
# storage root itself may be missing, never its parent or an extra grant.
handles = {}
for root in reversed(roots):
    if not valid(root): sys.exit(78)
    if within(root, home):
        base, fd = home, account
    elif within(root, "/tmp"):
        base, fd = "/tmp", open_directory("/tmp")
        s = os.fstat(fd)
        if s.st_uid or not s.st_mode & stat.S_ISVTX: sys.exit(78)
    elif uid == 0 and within(root, "/home/.rag"):
        base, fd = "/home", open_directory("/home")
        s = os.fstat(fd)
        if s.st_uid or s.st_mode & 0o022: sys.exit(78)
    else: sys.exit(78)
    create = root == roots[0] == destination and root != origin and length != "delete" and root != base
    if create:
        parent = os.path.dirname(root)
        fd = descend(fd, base, parent, False)
        base = parent
    handles[root] = descend(fd, base, root, create)

dirs = {}
for p, root in ((source, origin), (path, destination)):
    if not p: continue
    directory = os.path.dirname(p)
    if directory not in dirs:
        dirs[directory] = descend(handles[root], root, directory, p == path and length != "delete")
for directory, fd in sorted(dirs.items()):
    fcntl.flock(fd, fcntl.LOCK_EX)
    pinned(fd, directory)

def check(p, version):
    directory, name = os.path.split(p)
    fd = dirs[directory]
    pinned(fd, directory)
    old = info(checked_name(name), fd)
    if old and old["type"] != "file": sys.exit(75)
    if version == "absent" and old: sys.exit(76)
    if version not in ("absent","any") and (not old or version != old["version"]): sys.exit(73)
    mode = None
    if old:
        s = os.lstat(name, dir_fd=fd)
        if not stat.S_ISREG(s.st_mode) or s.st_nlink != 1 or s.st_uid != uid: sys.exit(78)
        mode = s.st_mode & 0o777
    return fd, name, mode
if source: srcfd, src, srcmode = check(source, source_version)
destfd, dest, oldmode = check(path, guard)
if length == "delete":
    os.unlink(dest, dir_fd=destfd)
    print("{}")
else:
    tmp = ".write-"+secrets.token_hex(12)
    os.umask(0)
    mode = srcmode if source else oldmode if oldmode is not None else 0o600
    # A private home can hide a 0644 file. The public temporary tree cannot.
    if within(path, "/tmp"): mode &= 0o700
    out = os.open(tmp, os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW, 0o600, dir_fd=destfd)
    identity = os.fstat(out)
    try:
        with os.fdopen(out, "wb") as stream:
            n = int(length)
            digest = hashlib.sha256()
            while n:
                chunk = sys.stdin.buffer.read(min(n,131072))
                if not chunk: sys.exit(77)
                stream.write(chunk)
                digest.update(chunk)
                n -= len(chunk)
            stream.flush()
            if digest.hexdigest() != expected_hash: sys.exit(77)
            if source: check(source, source_version)
            check(path, guard)
            staged = os.lstat(tmp, dir_fd=destfd)
            if not os.path.samestat(identity, staged) or staged.st_nlink != 1: sys.exit(73)
            if mode != 0o600: os.fchmod(out, mode)
            if guard == "absent": os.link(tmp, dest, src_dir_fd=destfd, dst_dir_fd=destfd, follow_symlinks=False)
            else: os.replace(tmp, dest, src_dir_fd=destfd, dst_dir_fd=destfd)
    except FileExistsError: sys.exit(76)
    finally:
        try:
            if os.path.samestat(identity, os.lstat(tmp, dir_fd=destfd)): os.unlink(tmp, dir_fd=destfd)
        except FileNotFoundError: pass
    result = dict(operation="update" if oldmode is not None else "create", version=info(dest, destfd)["version"])
    if source:
        try:
            pinned(srcfd, os.path.dirname(source))
            current = info(src, srcfd)
            if not current or source_version != current["version"]: raise OSError("SSH move source changed")
            os.unlink(src, dir_fd=srcfd)
        except OSError as e: result["sourceFailure"] = str(e)
    print(json.dumps(result))
`.trim().split('\n'))
