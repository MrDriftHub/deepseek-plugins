import type { WorkspaceFileSearchRequest } from '@deepseek-ai/dsh-api-workspace-files'
import type { SubprocessSpawnSpec } from '@deepseek-ai/dsh-subprocess'
import { directories, python } from './file-commands.js'
import { attachmentInputDirectory } from './attachment-directory.js'

export type WorkspaceSearchExecutable = { readonly packaged: string } & (
  | { readonly kind: 'ripgrep'; readonly remote: string }
  | { readonly kind: 'directory-scan'; readonly inputs: WorkspaceFileSearchRequest; readonly maxEntries: number }
)

// Emit the same NUL-delimited file names and incomplete exit status as rg.
// A tree with applicable ignore policy is skipped if rg cannot apply it.
const directoryScan = directories + String.raw`
import json, errno
workspace, raw = sys.argv[1:]
policy = json.loads(raw)
vcs = {'.git', '.svn', '.hg', '.bzr', '.jj', '.sl'}
reserved = '/${attachmentInputDirectory}/'
exclude = set(policy['excludedPaths'])
limit = policy['maxEntries']
visited = admitted = 0
incomplete = False

def ignored(fd):
    if policy['respectGitignore']:
        for name in ('.git', '.gitignore', '.ignore', '.rgignore'):
            try: os.stat(name, dir_fd=fd, follow_symlinks=False)
            except FileNotFoundError: continue
            return True
    return False

def visit(fd, prefix, depth):
    global visited, admitted, incomplete
    pinned(fd, workspace+prefix)
    if depth >= 128 or ignored(fd):
        incomplete = True
        return
    with os.scandir(fd) as entries:
        for entry in entries:
            visited += 1
            if visited > limit * 4 + 1024 or admitted > limit: sys.exit(2)
            name = entry.name
            path = prefix+'/'+name
            if name in vcs or name in exclude or path[1:] in exclude or reserved in path+'/': continue
            if not policy['includeHidden'] and name.startswith('.'): continue
            try:
                if entry.is_dir(follow_symlinks=False):
                    nested = child(fd, name)
                    try: visit(nested, path, depth+1)
                    finally: os.close(nested)
                elif entry.is_file(follow_symlinks=False):
                    sys.stdout.buffer.write(os.fsencode(path[1:])+b'\0')
                    admitted += 1
            except OSError as e:
                if e.errno not in (errno.ELOOP, errno.EACCES, errno.EPERM, errno.ENOENT, errno.ENOTDIR): raise
                incomplete = True

try:
    if not workspace.startswith('/') or reserved in workspace+'/': sys.exit(3)
    fd = os.open('/', os.O_RDONLY | os.O_DIRECTORY)
    for part in workspace[1:].split('/'):
        if ignored(fd): sys.exit(2)
        nxt = child(fd, part)
        os.close(fd)
        fd = nxt
    visit(fd, '', 0)
    if incomplete: sys.exit(2)
except OSError: sys.exit(3)
`

export function workspaceSearchSpec(search: WorkspaceSearchExecutable, spec: SubprocessSpawnSpec): SubprocessSpawnSpec {
  if (search.kind === 'directory-scan') {
    return {
      ...spec, cwd: '/',
      argv: [...python, directoryScan, spec.cwd, JSON.stringify({
        excludedPaths: search.inputs.excludedPaths, includeHidden: search.inputs.includeHidden,
        respectGitignore: search.inputs.respectGitignore, maxEntries: search.maxEntries,
      })],
    }
  }
  return { ...spec, argv: [search.remote, ...spec.argv.slice(1),
    '--glob=!**/' + attachmentInputDirectory, '--glob=!**/' + attachmentInputDirectory + '/**'] }
}
