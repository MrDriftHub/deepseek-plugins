import { directories } from './file-commands.js'

// The caller has validated the path grammar. Walk the existing workspace before
// creating private directories. Never follow a user-controlled link on a retry.
export const sessionCommand = directories + `
import errno, hashlib, secrets, signal
op, home, path, digest, size = sys.argv[1:]
size = int(size)
block = 131072

def private(s, mask=0o077):
    if s.st_uid != os.geteuid() or s.st_mode & mask: sys.exit(72)

def regular(s):
    if not stat.S_ISREG(s.st_mode) or s.st_nlink != 1: sys.exit(72)
    private(s)

def locate():
    parent = open_directory(home)
    private(os.fstat(parent))
    directory = home
    parts = path[len(home)+1:].split('/')
    # The chat plugin provisions the private directory before accepting an upload.
    chat = parts[0] == '.tmp' and len(parts) == 4
    session = False
    for name in parts[:-1]:
        if name == '.session': session = True
        nxt = child(parent, name, session and op == 'write')
        os.close(parent)
        parent = nxt
        directory += '/' + name
        pinned(parent, directory)
        private(os.fstat(parent), 0o077 if session or chat else 0o022)
    return parent, directory, checked_name(parts[-1])

def verify(source):
    fd = source.fileno()
    info = os.fstat(fd)
    regular(info)
    if info.st_size != size: sys.exit(77)
    sha = hashlib.sha256()
    hashes = []
    remaining = size
    while remaining:
        chunk = source.read(min(block, remaining))
        if not chunk: sys.exit(77)
        sha.update(chunk)
        if op == 'read': hashes.append(hashlib.sha256(chunk).digest())
        remaining -= len(chunk)
    if sha.hexdigest() != digest or info.st_ctime_ns != os.fstat(fd).st_ctime_ns: sys.exit(77)
    return hashes

def receive(parent, directory, name):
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
            verify(out)
            if not os.path.samestat(os.fstat(fd), os.lstat(tmp, dir_fd=parent)): sys.exit(72)
            try: regular(os.lstat(name, dir_fd=parent))
            except FileNotFoundError: pass
            pinned(parent, directory)
            os.replace(tmp, name, src_dir_fd=parent, dst_dir_fd=parent)
    finally:
        try: os.unlink(tmp, dir_fd=parent)
        except FileNotFoundError: pass

def send(parent, name):
    regular(os.lstat(name, dir_fd=parent))
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
    with os.fdopen(fd, 'rb') as source:
        pinned(fd, path)
        hashes = verify(source)
        pinned(fd, path)
        if op == 'verify': return
        # No bytes leave before the complete digest matches. Re-check each
        # block from the same descriptor to reject edits during a slow read.
        source.seek(0)
        for expected in hashes:
            chunk = source.read(block)
            if hashlib.sha256(chunk).digest() != expected: sys.exit(77)
            sys.stdout.buffer.write(chunk)

try:
    parent, directory, name = locate()
    if op == 'write': receive(parent, directory, name)
    else: send(parent, name)
except FileNotFoundError: sys.exit(70)
except (PermissionError, NotADirectoryError, IsADirectoryError): sys.exit(72)
except OSError as error:
    if error.errno == errno.ELOOP: sys.exit(72)
    raise
`
