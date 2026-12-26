import { posix } from 'node:path'
import { SandboxProvider, SandboxUnavailableError, type SandboxPolicy, type ConfinedArgv } from '@deepseek-ai/dsh-sandbox'
import { connection } from './connection.js'
import { directories } from '../commands/file-commands.js'

// Landlock does not mediate these metadata changes. Install the additional
// filter before exec. Both steps are mandatory, including for root sessions.
const restrictMetadata = [
  'chmod', 'fchmod', 'fchmodat', 'fchmodat2', 'chown', 'fchown', 'lchown', 'fchownat',
  'utime', 'utimes', 'utimensat', 'futimesat', 'setxattr', 'fsetxattr', 'lsetxattr',
  'removexattr', 'fremovexattr', 'lremovexattr', 'io_uring_setup', 'ptrace', 'process_vm_writev',
]

export function filterSource(extra: readonly string[] = []) {
  return [
    'import errno, os, sys, seccomp',
    'f = seccomp.SyscallFilter(defaction=seccomp.ALLOW)',
    'for name in ' + JSON.stringify([...restrictMetadata, ...extra]) + ':',
    '    f.add_rule(seccomp.ERRNO(errno.EPERM), name)',
    'f.load()',
  ].join('\n')
}

const rights = 'write-file,remove-dir,remove-file,make-char,make-dir,make-reg,make-sock,make-fifo,make-block,make-sym,refer,truncate'
const restrict = [
  directories,
  'import pwd',
  'try:',
  ...filterSource().split('\n').map(line => '    ' + line),
  '    rights = sys.argv[1]',
  '    args = ["/usr/bin/setpriv", "--nnp", "--landlock-access", "fs:"+rights, "--landlock-rule", "path-beneath:write-file,truncate:/dev/null"]',
  '    if os.getuid() == 0: args.append("--bounding-set=-all")',
  // Pin each directory before verifying it. Replacing a workspace with a link
  // between validation and exec must not redirect a grant.
  // The login and the verified deployment scope must agree. Never use a tool's HOME or cwd.
  '    home = sys.argv[3]',
  '    if home:',
  '        uid = os.getuid()',
  '        if pwd.getpwuid(uid).pw_dir != home: raise ValueError("SSH home mismatch")',
  '        parent = open_directory(home)',
  '        if os.fstat(parent).st_uid != uid or stat.S_IMODE(os.fstat(parent).st_mode) != 0o700: raise ValueError("invalid account home")',
  '        for parts in ((".cache",), (".config", "libreoffice")):',
  '            fd = os.dup(parent)',
  '            for part in parts:',
  '                nxt = child(fd, part, True)',
  '                os.close(fd)',
  '                fd = nxt',
  '                if os.fstat(fd).st_uid != uid: raise ValueError("invalid application directory owner")',
  '            pinned(fd, os.path.join(home, *parts))',
  '            os.set_inheritable(fd, True)',
  '            args.extend(["--landlock-rule", "path-beneath:"+rights+":/proc/self/fd/"+str(fd)])',
  '    for path in sys.argv[4:4+int(sys.argv[2])]:',
  '        fd = os.open(path, os.O_PATH | os.O_DIRECTORY | os.O_NOFOLLOW)',
  '        ref = "/proc/self/fd/"+str(fd)',
  '        if os.readlink(ref) != path: raise ValueError("non-canonical root")',
  '        os.set_inheritable(fd, True)',
  '        args.extend(["--landlock-rule", "path-beneath:"+rights+":"+ref])',
  '    os.execv(args[0], args+["--"]+sys.argv[4+int(sys.argv[2]):])',
  'except Exception as error:',
  '    sys.exit("SSH sandbox setup failed: "+str(error))',
].join('\n')

export function confinedCommand(argv: readonly string[], policy: SandboxPolicy, accountHome?: string) {
  const roots = policy.mode === 'workspace-write'
    ? [...new Set([policy.workspaceRoot, ...policy.additionalWritableRoots ?? [], '/tmp'])]
    : []
  for (const root of roots) {
    if (!root.startsWith('/') || root === '/' || root !== posix.resolve(root) || /[\0\r\n]/.test(root)) {
      throw new SandboxUnavailableError(policy.mode, 'Expected a canonical Linux workspace directory')
    }
  }
  const home = policy.mode === 'workspace-write' && accountHome !== undefined ? accountHome : ''
  if (home && (home === '/' || !posix.isAbsolute(home) || posix.resolve(home) !== home
    || !(policy.workspaceRoot === home || policy.workspaceRoot.startsWith(home + '/')))) {
    throw new SandboxUnavailableError(policy.mode, 'Workspace is outside the authenticated SSH home')
  }
  return ['/usr/bin/python3', '-I', '-B', '-c', restrict, rights, String(roots.length), home, ...roots, ...argv]
}

// Environment supplied by a tool applies to the command, never to the sandbox launcher.
export function withEnvironment(argv: readonly string[], env?: NodeJS.ProcessEnv) {
  const unset: string[] = [], values: string[] = []
  for (const [name, value] of Object.entries(env ?? {})) {
    if (!/^[a-zA-Z_][a-zA-Z_0-9]*$/.test(name)) throw new Error('Invalid environment variable name')
    if (value === undefined) unset.push('-u', name)
    else values.push(name + '=' + value)
  }
  if (!unset.length && !values.length) return argv
  const start = argv[4] === restrict ? 8 + Number(argv[6]) : 0
  return [...argv.slice(0, start), '/usr/bin/env', ...unset, '--', ...values, ...argv.slice(start)]
}

export class NativeSandbox extends SandboxProvider {
  static inject = ['ssh']
  async confine(argv: readonly string[], policy: SandboxPolicy, signal?: AbortSignal): Promise<ConfinedArgv> {
    signal?.throwIfAborted()
    return {
      argv: confinedCommand(argv, policy, connection(this.ctx).accountHome), enforcement: 'full',
      denialSignatures: ['Permission denied', 'Operation not permitted', 'Read-only file system'],
      runnerFailureRules: [{ fatalSignatures: ['setpriv:', 'SSH sandbox setup failed:', '/usr/bin/python3:'] }],
    }
  }
}
