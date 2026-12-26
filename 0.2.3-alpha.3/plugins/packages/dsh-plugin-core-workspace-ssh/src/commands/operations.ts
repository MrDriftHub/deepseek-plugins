import { workspaceSearchSpec } from './workspace-file-search.js'
import { directories, python, releaseOffice } from './file-commands.js'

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

/** Translate checked workspace operations into commands for this Linux account. */
export const operations = Object.freeze({
  releaseOffice: (home: string, file: string, version: string) => [...python, releaseOffice, file, home, version],
  read: (home: string, path: string, start: string, length: string) => [...python, readFile, home, path, start, length],
  createChild: (home: string, directory: string, name: string) =>
    ['/bin/sh', '-c', makeChild, 'dsh-account-directory', home, directory, name],
  search: workspaceSearchSpec,
})
