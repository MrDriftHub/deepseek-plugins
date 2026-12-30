import { posix } from 'node:path'
import { SandboxProvider, SandboxUnavailableError, type SandboxPolicy, type ConfinedArgv } from '@deepseek-ai/dsh-sandbox'
import { enterAccount, accountFilter, verifyAccount } from './linux419.js'
import { connection } from './connection.js'
import { directories } from '../commands/file-commands.js'

// Keep metadata and process restrictions for both SSH and the Web worker.
const restrictMetadata = [
  'chmod', 'fchmod', 'fchmodat', 'fchmodat2', 'chown', 'fchown', 'lchown', 'fchownat',
  'utime', 'utimes', 'utimensat', 'futimesat', 'setxattr', 'fsetxattr', 'lsetxattr',
  'removexattr', 'fremovexattr', 'lremovexattr', 'io_uring_setup', 'ptrace', 'process_vm_writev',
]

export function filterSource(extra: readonly string[] = [], rules = '') {
  return [
    'import errno, os, sys, seccomp',
    'f = seccomp.SyscallFilter(defaction=seccomp.ALLOW)',
    'for name in ' + JSON.stringify([...restrictMetadata, ...extra]) + ':',
    '    f.add_rule(seccomp.ERRNO(errno.EPERM), name)',
    rules, 'f.load()',
  ].join('\n')
}

const launcher = [
  directories,
  'try:',
  ...[enterAccount, filterSource([], accountFilter), verifyAccount].flatMap(
    source => source.split('\n').map(line => '    ' + line)),
  'except Exception as error:',
  '    sys.exit("SSH sandbox setup failed: "+str(error))',
].join('\n')

const prefix = ['/usr/bin/python3', '-I', '-B', '-c', launcher] as const

export function isSandboxCommand(argv: readonly string[]) {
  return prefix.every((part, i) => argv[i] === part)
}

function refuse(message: string, mode: SandboxPolicy['mode'] = 'workspace-write'): never {
  const error = new SandboxUnavailableError(mode)
  error.message = message
  throw error
}

function memberHome(home?: string): asserts home is string {
  if (!home || home === '/root') refuse('部署管理员禁止通过工作区执行 root 命令或打开终端。')
  if (!/^\/home\/[a-z0-9][a-z0-9_.-]{2,63}$/.test(home) || home === '/home/root') refuse('Invalid authenticated SSH home')
}

function within(root: string, path: string) {
  return (path === root || path.startsWith(root + '/')) && !/[\0\r\n]/.test(path) && path === posix.resolve(path)
}

// The caller supplies a command, never the identity used on the setup transport.
export function bindSandbox(argv: readonly string[], login: { name: string, home: string, ids: string }, cwd: string) {
  if (!isSandboxCommand(argv)) return undefined
  memberHome(login.home)
  if (!/^u_[0-9a-f]{12}$/.test(login.name) || !/^[1-9]\d*:[1-9]\d*$/.test(login.ids)
    || argv[5] !== login.home || !argv[6] || !within(login.home, cwd)) {
    refuse('SSH sandbox identity mismatch or invalid working directory')
  }
  return [...prefix, login.name, login.home, login.ids, cwd, ...argv.slice(6)]
}

export function confinedCommand(argv: readonly string[], policy: SandboxPolicy, accountHome?: string) {
  memberHome(accountHome)
  if (policy.mode !== 'workspace-write') refuse('只读模式不允许执行 SSH 命令或打开模型终端。', policy.mode)
  if (!argv[0] || !within(accountHome, policy.workspaceRoot)) refuse('Workspace is outside the authenticated SSH home')
  for (const path of policy.additionalWritableRoots ?? []) {
    if (!within(accountHome, path) && !within('/tmp', path)) refuse('Writable root is outside the authenticated SSH home')
  }
  return [...prefix, accountHome, ...argv]
}

// Apply tool environment only after the account and its privileges have been fixed.
const identityVariables = new Set(['HOME', 'USER', 'LOGNAME', 'TMPDIR', 'PWD', 'SHELL'])
export function withEnvironment(argv: readonly string[], env?: NodeJS.ProcessEnv) {
  const unset: string[] = [], values: string[] = []
  const start = isSandboxCommand(argv) ? 6 : 0
  for (const [name, value] of Object.entries(env ?? {})) {
    if (!/^[a-zA-Z_][a-zA-Z_0-9]*$/.test(name)) throw new Error('Invalid environment variable name')
    if (start && identityVariables.has(name)) continue
    if (value === undefined) unset.push('-u', name)
    else values.push(name + '=' + value)
  }
  if (!unset.length && !values.length) return argv
  return [...argv.slice(0, start), '/usr/bin/env', ...unset, '--', ...values, ...argv.slice(start)]
}

export class NativeSandbox extends SandboxProvider {
  static inject = ['ssh']

  async confine(argv: readonly string[], policy: SandboxPolicy, signal?: AbortSignal): Promise<ConfinedArgv> {
    signal?.throwIfAborted()
    const ssh = connection(this.ctx)
    return {
      argv: confinedCommand(argv, policy, ssh.accountHome),
      // Linux permissions apply to the whole member account, including sibling workspaces.
      enforcement: 'partial',
      denialSignatures: ['Permission denied', 'Operation not permitted', 'Read-only file system'],
      runnerFailureRules: [{ fatalSignatures: ['setpriv:', 'SSH sandbox setup failed:', '/usr/bin/python3:'] }],
    }
  }
}
