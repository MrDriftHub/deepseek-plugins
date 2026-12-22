import { posix } from 'node:path'
import { SandboxProvider, SandboxUnavailableError, type SandboxPolicy, type ConfinedArgv } from '@deepseek-ai/dsh-sandbox'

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
  'import os, sys',
  'try:',
  ...filterSource().split('\n').map(line => '    ' + line),
  '    rights = sys.argv[1]',
  '    args = ["/usr/bin/setpriv", "--nnp", "--landlock-access", "fs:"+rights, "--landlock-rule", "path-beneath:write-file,truncate:/dev/null"]',
  '    if os.getuid() == 0: args.append("--bounding-set=-all")',
  // Pin each directory before verifying it. Replacing a workspace with a link
  // between validation and exec must not redirect a grant.
  '    for path in sys.argv[3:3+int(sys.argv[2])]:',
  '        fd = os.open(path, os.O_PATH | os.O_DIRECTORY | os.O_NOFOLLOW)',
  '        ref = "/proc/self/fd/"+str(fd)',
  '        if os.readlink(ref) != path: raise ValueError("non-canonical root")',
  '        os.set_inheritable(fd, True)',
  '        args.extend(["--landlock-rule", "path-beneath:"+rights+":"+ref])',
  '    os.execv(args[0], args+["--"]+sys.argv[3+int(sys.argv[2]):])',
  'except Exception as error:',
  '    sys.exit("SSH sandbox setup failed: "+str(error))',
].join('\n')

export function confinedCommand(argv: readonly string[], policy: SandboxPolicy) {
  const roots = policy.mode === 'workspace-write'
    ? [...new Set([policy.workspaceRoot, ...policy.additionalWritableRoots ?? [], '/tmp'])]
    : []
  for (const root of roots) {
    if (!root.startsWith('/') || root === '/' || root !== posix.resolve(root) || /[\0\r\n]/.test(root)) {
      throw new SandboxUnavailableError(policy.mode, 'Expected a canonical Linux workspace directory')
    }
  }
  return ['/usr/bin/python3', '-I', '-B', '-c', restrict, rights, String(roots.length), ...roots, ...argv]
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
  const start = argv[4] === restrict ? 7 + Number(argv[6]) : 0
  return [...argv.slice(0, start), '/usr/bin/env', ...unset, '--', ...values, ...argv.slice(start)]
}

export class NativeSandbox extends SandboxProvider {
  async confine(argv: readonly string[], policy: SandboxPolicy, signal?: AbortSignal): Promise<ConfinedArgv> {
    signal?.throwIfAborted()
    return {
      argv: confinedCommand(argv, policy), enforcement: 'full',
      denialSignatures: ['Permission denied', 'Operation not permitted', 'Read-only file system'],
      runnerFailureRules: [{ fatalSignatures: ['setpriv:', 'SSH sandbox setup failed:', '/usr/bin/python3:'] }],
    }
  }
}
