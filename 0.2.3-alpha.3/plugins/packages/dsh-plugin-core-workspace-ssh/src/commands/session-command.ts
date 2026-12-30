import { directories } from './file-commands.js'

export const verificationBatchLimit = 128
// Linux paths are shorter than 4096 bytes. JSON can double quotes in a path.
export const verificationInputLimit = verificationBatchLimit * (2 * 4096 + 128)
export const verificationOutputLimit = verificationBatchLimit * 12 + 2

// The caller has validated the path grammar. Walk the existing workspace before
// creating private directories. Never follow a user-controlled link on a retry.
export const sessionCommand = directories + `
import errno, hashlib
op, home, *args = sys.argv[1:]
borrowed = op == 'borrow'
if borrowed:
    import pwd
    login = home
    op, home, *args = args
    account = pwd.getpwuid(os.geteuid())
    if (op not in ('read', 'verifyMany') or os.geteuid() == 0 or account.pw_name != login
        or account.pw_dir != home or account.pw_gid != os.getegid()): sys.exit(72)
block = 131072

class Corrupt(Exception): pass

def private(s, mask=0o077):
    if s.st_uid != os.geteuid() or s.st_mode & mask: sys.exit(72)

def regular(s):
    if not stat.S_ISREG(s.st_mode) or s.st_nlink != 1: sys.exit(72)
    private(s)

def transfer(root, path, digest, size):
    if not path.startswith(home + '/'): sys.exit(72)
    pinned(root, home)
    private(os.fstat(root))
    directory = home
    parts = path[len(home)+1:].split('/')
    # The chat plugin provisions the private directory before accepting an upload.
    chat = parts[0] == '.tmp' and len(parts) == 4
    session = False
    parent = os.dup(root)
    try:
        for name in parts[:-1]:
            if name == '.session': session = True
            nxt = child(parent, name, session and op == 'write')
            os.close(parent)
            parent = nxt
            directory += '/' + name
            pinned(parent, directory)
            private(os.fstat(parent), 0o077 if session or chat else 0o022)
        name = checked_name(parts[-1])
        if op == 'write': receive(parent, directory, name, digest, size)
        else: send(parent, name, path, digest, size)
    finally:
        os.close(parent)

def verify(source, digest, size):
    fd = source.fileno()
    info = os.fstat(fd)
    regular(info)
    if info.st_size != size: raise Corrupt()
    sha = hashlib.sha256()
    hashes = []
    remaining = size
    while remaining:
        chunk = source.read(min(block, remaining))
        if not chunk: raise Corrupt()
        sha.update(chunk)
        if op == 'read': hashes.append(hashlib.sha256(chunk).digest())
        remaining -= len(chunk)
    if sha.hexdigest() != digest or info.st_ctime_ns != os.fstat(fd).st_ctime_ns: raise Corrupt()
    return hashes

def receive(parent, directory, name, digest, size):
    import secrets, signal
    def stop(*args): raise SystemExit(1)
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    tmp = '.receiving-' + secrets.token_hex(16)
    fd = os.open(tmp, os.O_RDWR | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=parent)
    try:
        with os.fdopen(fd, 'w+b') as out:
            remaining = size
            while remaining:
                chunk = sys.stdin.buffer.read(min(block, remaining))
                if not chunk: sys.exit(1)
                out.write(chunk)
                remaining -= len(chunk)
            # A clean end of the source iterator is required even for empty files.
            if sys.stdin.buffer.read(1) != b'!': sys.exit(1)
            out.flush()
            os.fchmod(fd, 0o400)
            out.seek(0)
            verify(out, digest, size)
            if not os.path.samestat(os.fstat(fd), os.lstat(tmp, dir_fd=parent)): sys.exit(72)
            try: regular(os.lstat(name, dir_fd=parent))
            except FileNotFoundError: pass
            pinned(parent, directory)
            os.replace(tmp, name, src_dir_fd=parent, dst_dir_fd=parent)
    finally:
        try: os.unlink(tmp, dir_fd=parent)
        except FileNotFoundError: pass

def send(parent, name, path, digest, size):
    regular(os.lstat(name, dir_fd=parent))
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
    with os.fdopen(fd, 'rb') as source:
        pinned(fd, path)
        hashes = verify(source, digest, size)
        pinned(fd, path)
        if op != 'read': return
        # No bytes leave before the complete digest matches. Re-check each
        # block from the same descriptor to reject edits during a slow read.
        source.seek(0)
        for expected in hashes:
            chunk = source.read(block)
            if hashlib.sha256(chunk).digest() != expected: raise Corrupt()
            sys.stdout.buffer.write(chunk)

def verify_many(root):
    import json
    data = sys.stdin.buffer.read(${verificationInputLimit} + 1)
    if len(data) > ${verificationInputLimit}: sys.exit(72)
    rows = json.loads(data)
    if not isinstance(rows, list) or len(rows) > ${verificationBatchLimit}: sys.exit(72)
    results = []
    for path, digest, size in rows:
        try: transfer(root, path, digest, size)
        except FileNotFoundError: results.append('missing')
        except Corrupt: results.append('corrupt')
        else: results.append('ok')
    print(json.dumps(results, separators=(',', ':')))

try:
    root = open_directory(home)
    try:
        if borrowed:
            s = os.fstat(root)
            if s.st_uid != account.pw_uid or s.st_gid != account.pw_gid or stat.S_IMODE(s.st_mode) != 0o700: sys.exit(72)
        if op == 'verifyMany': verify_many(root)
        else:
            path, digest, size = args
            transfer(root, path, digest, int(size))
    finally:
        os.close(root)
except Corrupt: sys.exit(77)
except FileNotFoundError: sys.exit(70)
except (PermissionError, NotADirectoryError, IsADirectoryError): sys.exit(72)
except OSError as error:
    if error.errno == errno.ELOOP: sys.exit(72)
    raise
`
