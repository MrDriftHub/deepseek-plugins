/** Native workspace directory preparation and short-lived filesystem access over SSH. */
import { readFile } from 'node:fs/promises'
import { isIP } from 'node:net'
import { dirname, posix, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import {
  openSshExecutionScope, openPrivilegedSshExecutionScope, type ExecutionAccount, type SshExecutionProviders, type SshExecutionScope,
} from './central-execution.js'
import { workspaceOwnershipKey, type CentralWorkspaceAccess, type CentralWorkspaceOptions, type WorkspaceOwnershipV1 } from './central-workspaces.js'
import { providerForScope } from './execution-adapter.js'
import { managedAccountsLock, managedHomeRetirementRoot } from './managed-accounts-lock.js'
import { createMemberHomeArchive, memberHomeArchiveKey } from './member-home-archive.js'
import { assertAccountId, assertAccountUsername, usernameFor } from './policy.js'
import { EnvironmentError } from './types.js'
import type { WindowsSshEndpoint } from './windows-ssh.js'

export const name = 'workspace-execution'
export const workspaceExecutionKey = 'platform.workspaceExecution.v1'
const sessionOwnershipKey = 'platform.sessionOwnership.v1'
export const inject = ['sandboxPolicy', sessionOwnershipKey]

export interface Config {
  /** OpenSSH alias without a username. The member's Unix identity is derived from the account id. */
  readonly memberHost: string
  /** OpenSSH alias for the fixed deployment administrator's root workloads and maintenance. */
  readonly administratorHost: string
  /** Absolute path and SHA-256 of the installed official helper on the execution machine. */
  readonly helper: string
  readonly helperHash: string
  /** Absolute remote Node path when the helper is a script. Omit for an executable helper. */
  readonly nodeExecutable?: string
  /** Matching official PTC worker installed on both execution targets, and its SHA-256. */
  readonly ptcBootstrapPath?: string
  readonly ptcBootstrapHash?: string
  /** Local JSON file containing the trusted SSH targets selected by the Windows deployment. */
  readonly windowsSshConfig?: string
  /** Root-owned directory on the execution machine for deleted member homes. */
  readonly archiveDirectory?: string
  /** Root-managed authorized keys used when the first workspace creates a member account. */
  readonly memberProvisioning?: {
    readonly authorizedKeysSource: string
    readonly authorizedKeysDirectory: string
  } | null
}

export const Config: z<Config> = z.object({
  memberHost: z.string().required(),
  administratorHost: z.string().required(),
  helper: z.string().required(),
  helperHash: z.string().required(),
  nodeExecutable: z.string(),
  ptcBootstrapPath: z.string(),
  ptcBootstrapHash: z.string(),
  windowsSshConfig: z.string(),
  archiveDirectory: z.string(),
  memberProvisioning: z.union([z.const(null), z.object({
    authorizedKeysSource: z.string().required(), authorizedKeysDirectory: z.string().required(),
  })]),
})

interface WorkspaceRequest {
  readonly prepareDefault?: boolean
  readonly signal?: AbortSignal
}

export interface WorkspaceExecutionV1 extends CentralWorkspaceOptions {
  readonly version: 1
  execution(accountId: string, request?: WorkspaceRequest): Promise<CentralWorkspaceAccess & {
    release(): Promise<void>
  }>
  /** The caller owns the scope and chooses a previously authorized working directory for the Agent. */
  openScope(accountId: string, signal?: AbortSignal): Promise<SshExecutionScope>
}

interface SessionOwnershipReader {
  readonly version: 1
  hasSessionHistory(accountId: string): boolean
}

const checkHome = [
  'set -eu',
  'uid=$(/usr/bin/id -u)',
  '[ "$(/usr/bin/id -un)" = "$1" ] || exit 20',
  'if [ "$1" = root ]; then [ "$uid" = 0 ]; else [ "$uid" != 0 ]; fi || exit 20',
  'entry=$(/usr/bin/getent passwd "$1") || exit 20',
  '[ "$(printf "%s\\n" "$entry" | /usr/bin/cut -d: -f6)" = "$2" ] || exit 20',
  '[ ! -L "$2" ] && [ -d "$2" ] && [ "$(/usr/bin/realpath -e -- "$2")" = "$2" ] || exit 20',
  '[ "$(/usr/bin/stat -c "%u:%a" -- "$2")" = "$uid:700" ] || exit 20',
  '[ "$4" = prepare-default ] || exit 0',
  '[ ! -L "$3" ] || exit 21',
  'if [ ! -d "$3" ]; then (umask 077; /usr/bin/mkdir -- "$3") || [ -d "$3" ] || exit 21; fi',
  '[ ! -L "$3" ] && [ -d "$3" ] && [ "$(/usr/bin/realpath -e -- "$3")" = "$3" ] || exit 21',
  '[ "$(/usr/bin/stat -c "%u" -- "$3")" = "$uid" ] || exit 21',
].join('\n')

const provisionMember = [
  'set -eu',
  '[ "$(/usr/bin/id -u)" = 0 ] || exit 20',
  'case "$1" in u_[0-9a-f]*) ;; *) exit 20 ;; esac',
  'case "$2" in /home/*) ;; *) exit 20 ;; esac',
  '[ ! -L "$3" ] && [ -s "$3" ] && [ -f "$3" ] || exit 22',
  '[ "$(/usr/bin/realpath -e -- "$3")" = "$3" ] && [ "$(/usr/bin/stat -c "%u" -- "$3")" = 0 ] || exit 22',
  '[ ! -L "$4" ] && [ -d "$4" ] && [ "$(/usr/bin/realpath -e -- "$4")" = "$4" ] || exit 22',
  '[ "$(/usr/bin/stat -c "%u:%a" -- "$4")" = 0:755 ] || exit 22',
  ...managedAccountsLock,
  'retired=' + managedHomeRetirementRoot,
  'if [ -e "$retired" ] || [ -L "$retired" ]; then',
  '  [ ! -L "$retired" ] && [ -d "$retired" ] && [ "$(/usr/bin/realpath -e -- "$retired")" = "$retired" ] || exit 20',
  '  [ "$(/usr/bin/stat -c "%u:%a" -- "$retired")" = 0:700 ] || exit 20',
  '  marker="$retired/$5.deleted"',
  '  [ ! -e "$marker" ] && [ ! -L "$marker" ] || exit 20',
  'fi',
  'entry=$(/usr/bin/getent passwd "$1") || {',
  '  [ ! -e "$2" ] && [ ! -L "$2" ] || exit 20',
  '  /usr/sbin/useradd --no-create-home --home-dir "$2" --user-group --shell /bin/sh "$1"',
  '  entry=$(/usr/bin/getent passwd "$1") || exit 20',
  '}',
  'uid=$(/usr/bin/id -u "$1")',
  '[ "$uid" != 0 ] && [ "$(printf "%s\\n" "$entry" | /usr/bin/cut -d: -f6)" = "$2" ] || exit 20',
  '[ ! -L "$2" ] || exit 20',
  'if [ ! -e "$2" ]; then /usr/bin/install -d -m 0700 -o "$uid" -g "$(/usr/bin/id -g "$1")" -- "$2"; fi',
  '[ -d "$2" ] && [ "$(/usr/bin/realpath -e -- "$2")" = "$2" ] || exit 20',
  '[ "$(/usr/bin/stat -c "%u:%a" -- "$2")" = "$uid:700" ] || exit 20',
  // On SSH hosts with private RAG storage, reserve its opaque directory before
  // admitting this home. The receipt volume is read-only to all SSH sessions.
  'if [ -f /run/dsh-rag-guard/enabled ]; then',
  '  receipt="/run/dsh-rag-guard/home-$(/usr/bin/stat -c "%d-%i" -- "$2")"; n=0',
  '  until [ -f "$receipt" ] && [ ! -L "$2/.rag" ] && [ -d "$2/.rag" ] && [ "$(cat "$receipt")" = "$(/usr/bin/stat -c "%d:%i" -- "$2/.rag")" ]; do',
  '    n=$((n+1)); [ "$n" -le 50 ] || exit 20; sleep 0.2',
  '  done',
  'fi',
  'key="$4/$1"',
  '[ ! -L "$key" ] || exit 22',
  'if [ -e "$key" ]; then',
  '  [ -f "$key" ] && [ "$(/usr/bin/stat -c "%u:%a" -- "$key")" = 0:644 ] && /usr/bin/cmp -s -- "$3" "$key" || exit 22',
  'else',
  '  staged=$(/usr/bin/mktemp -- "$4/.dsh-key-XXXXXXXX")',
  '  trap \'/usr/bin/rm -f -- "$staged"\' EXIT',
  '  /usr/bin/install -m 0644 -- "$3" "$staged"',
  '  /usr/bin/mv -T -- "$staged" "$key"',
  'fi',
].join('\n')

function validateConfig(config: Config): void {
  const alias = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/
  const absolute = (value: string) => posix.isAbsolute(value) && value === posix.normalize(value) && !/[\x00-\x1f]/u.test(value)
  if (!alias.test(config.memberHost) || !alias.test(config.administratorHost)
    || !absolute(config.helper) || !/^[0-9a-f]{64}$/u.test(config.helperHash)
    || (config.nodeExecutable !== undefined && !absolute(config.nodeExecutable))) {
    throw new EnvironmentError('WORKSPACE_EXECUTION_CONFIG', 'Workspace execution requires approved SSH aliases and a pinned helper')
  }
  const { ptcBootstrapPath, ptcBootstrapHash } = config
  if ((ptcBootstrapPath !== undefined || ptcBootstrapHash !== undefined) && (
    config.nodeExecutable === undefined || ptcBootstrapPath === undefined || !absolute(ptcBootstrapPath)
    || ptcBootstrapHash === undefined || !/^[a-f0-9]{64}$/u.test(ptcBootstrapHash)
  )) {
    throw new EnvironmentError('WORKSPACE_EXECUTION_CONFIG', 'SSH PTC requires a remote Node executable and an absolute bootstrap path with a SHA-256 digest')
  }
  const keys = config.memberProvisioning ?? undefined
  if (keys !== undefined && (!absolute(keys.authorizedKeysSource) || !absolute(keys.authorizedKeysDirectory)
    || keys.authorizedKeysSource === '/' || keys.authorizedKeysDirectory === '/')) {
    throw new EnvironmentError('WORKSPACE_EXECUTION_CONFIG', 'Member provisioning requires execution-host paths for the authorized keys')
  }
}

async function checkExecutionHome(
  scope: SshExecutionScope, username: string, prepareDefault: boolean, signal?: AbortSignal,
): Promise<void> {
  const subprocess = providerForScope(scope, 'subprocess')
  const result = await subprocess.spawn({
    argv: ['/bin/sh', '-c', checkHome, 'dsh-workspace', username, scope.home, scope.workspace,
      prepareDefault ? 'prepare-default' : 'verify-home'],
    cwd: '/',
    signal,
    graceMs: 1000,
    stdio: { stdin: 'ignore', stdout: { maxBytes: 4096 }, stderr: { maxBytes: 4096 } },
  }).done
  signal?.throwIfAborted()
  if (result.exitCode === 20) {
    throw new EnvironmentError('EXECUTION_IDENTITY_MISMATCH', 'The SSH login does not own the expected private Linux home')
  }
  if (result.exitCode !== 0) {
    throw new EnvironmentError('WORKSPACE_PREPARATION_FAILED', 'Could not prepare the account workspace directory')
  }
}

/** The caller supplies deployment configuration and an authoritative history reader. */
export function createWorkspaceExecution(
  owner: Context,
  config: Config & { readonly deploymentAdministratorId: string },
  history: SessionOwnershipReader,
  providers: SshExecutionProviders,
  authorizedUser: (accountId: string) => { readonly id: string; readonly username: string } | undefined,
): WorkspaceExecutionV1 {
  validateConfig(config)
  const adminId = assertAccountId(config.deploymentAdministratorId)
  const { helper, helperHash, nodeExecutable, memberHost, administratorHost, ptcBootstrapPath, ptcBootstrapHash } = config
  const helperLaunch = nodeExecutable === undefined
    ? { kind: 'executable' as const }
    : { kind: 'node-script' as const, node: nodeExecutable }
  const workloadLaunch = helperLaunch.kind === 'node-script' && ptcBootstrapPath !== undefined && ptcBootstrapHash !== undefined
    ? { ...helperLaunch, bootstrapPath: ptcBootstrapPath, bootstrapHash: ptcBootstrapHash }
    : helperLaunch

  const accountFor = (id: string): ExecutionAccount => {
    const accountId = assertAccountId(id)
    const user = authorizedUser(accountId)
    if (user === undefined || user.id !== accountId) throw new EnvironmentError('WORKSPACE_ACCESS_REVOKED', 'The account may not open an SSH execution scope')
    const username = assertAccountUsername(user.username)
    if (accountId !== adminId && username === 'root') throw new EnvironmentError('EXECUTION_ACCOUNT_MISMATCH', 'The root home belongs only to the deployment identity')
    return Object.freeze({ accountId, username, kind: accountId === adminId ? 'deployment-administrator' : 'member' })
  }

  const prepareAccount = async (account: ExecutionAccount, username: string, signal?: AbortSignal): Promise<void> => {
    const keys = config.memberProvisioning ?? undefined
    if (keys === undefined) return
    if (history.hasSessionHistory(account.accountId)) {
      throw new EnvironmentError('WORKSPACE_PREPARATION_FAILED', 'The account is not authorized for first-use workspace preparation')
    }
    const root = await openPrivilegedSshExecutionScope(owner, accountFor(adminId), {
      accountId: adminId, host: administratorHost, helper, helperHash, launch: helperLaunch,
    }, providers)
    try {
      signal?.throwIfAborted()
      if (accountFor(account.accountId).username !== account.username) throw new EnvironmentError('WORKSPACE_PREPARATION_FAILED', 'Workspace preparation authorization changed')
      const result = await providerForScope(root, 'subprocess').spawn({
        argv: ['/bin/sh', '-c', provisionMember, 'dsh-member', username, '/home/' + account.username,
          keys.authorizedKeysSource, keys.authorizedKeysDirectory, account.accountId],
        cwd: '/', signal, graceMs: 1000,
        stdio: { stdin: 'ignore', stdout: { maxBytes: 4096 }, stderr: { maxBytes: 4096 } },
      }).done
      signal?.throwIfAborted()
      if (result.exitCode !== 0) {
        throw new EnvironmentError('WORKSPACE_PREPARATION_FAILED', 'Could not provision the account on the configured Linux host')
      }
    } finally { await root.dispose() }
  }

  const open = async (account: ExecutionAccount, request: WorkspaceRequest): Promise<SshExecutionScope> => {
    owner.fiber.assertActive()
    request.signal?.throwIfAborted()
    const permit = () => {
      if (accountFor(account.accountId).username !== account.username) {
        throw new EnvironmentError('WORKSPACE_ACCESS_REVOKED', 'The account may not open an SSH execution scope')
      }
    }
    permit()
    const administrator = account.kind === 'deployment-administrator'
    const username = administrator ? 'root' : usernameFor(account.accountId)
    if (!administrator && request.prepareDefault === true) await prepareAccount(account, username, request.signal)
    const host = administrator ? administratorHost : memberHost
    const scope = await openSshExecutionScope(owner, account, {
      accountId: account.accountId, host, helper, helperHash, launch: workloadLaunch,
    }, providers)
    try {
      await checkExecutionHome(scope, username, request.prepareDefault === true, request.signal)
      permit()
      return scope
    } catch (error) {
      try { await scope.dispose() }
      catch (cleanup) { throw new AggregateError([error, cleanup], 'Workspace preparation and SSH cleanup failed') }
      throw error
    }
  }

  const service: WorkspaceExecutionV1 = {
    version: 1,
    identity: accountFor,
    async hasSessionHistory(id) {
      owner.fiber.assertActive()
      return history.hasSessionHistory(assertAccountId(id))
    },
    async execution(id, request = {}) {
      const account = accountFor(id)
      const scope = await open(account, request)
      const fs = () => providerForScope(scope, 'fs')
      return {
        account,
        fs: {
          resolve: (...args) => fs().resolve(...args),
          processPath: (...args) => fs().processPath(...args),
          stat: (...args) => fs().stat(...args),
        },
        release: () => scope.dispose(),
      }
    },
    openScope: (id, signal) => open(accountFor(id), { signal }),
  }
  return Object.freeze(service)
}

const packages: Record<keyof SshExecutionProviders, string> = {
  ssh: '@deepseek-ai/dsh-ssh',
  fs: '@deepseek-ai/dsh-fs-ssh',
  subprocess: '@deepseek-ai/dsh-subprocess-ssh',
  sandbox: '@deepseek-ai/dsh-sandbox-ssh',
  shell: '@deepseek-ai/dsh-bash-sandbox',
}

async function loadProvider<Key extends keyof SshExecutionProviders>(key: Key): Promise<SshExecutionProviders[Key]> {
  const module: { default?: SshExecutionProviders[Key] } = await import(packages[key])
  if (module.default === undefined) {
    throw new EnvironmentError('EXECUTION_PROVIDER_UNAVAILABLE', 'The official SSH provider is unavailable: ' + key)
  }
  return module.default
}

/** Resolve only deployment-owned aliases and leave key material to the SSH scope that uses it. */
export async function readWindowsSshTargets(file: string | undefined, aliases: readonly string[]): Promise<ReadonlyMap<string, WindowsSshEndpoint>> {
  if (!file?.trim()) throw new EnvironmentError('WORKSPACE_EXECUTION_CONFIG', 'Windows deployment requires DSH_EXECUTION_WINDOWS_SSH_CONFIG')
  const path = resolve(file)
  let config: unknown
  try { config = JSON.parse(await readFile(path, 'utf8')) } catch {
    throw new EnvironmentError('WORKSPACE_EXECUTION_CONFIG', 'Cannot read the Windows SSH targets file')
  }
  if (config === null || typeof config !== 'object' || Array.isArray(config)) {
    throw new EnvironmentError('WORKSPACE_EXECUTION_CONFIG', 'Windows SSH targets must be keyed by their configured aliases')
  }
  const targets = new Map<string, WindowsSshEndpoint>()
  for (const alias of new Set(aliases)) {
    const value = Object.hasOwn(config, alias) ? (config as Record<string, unknown>)[alias] : undefined
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw invalidWindowsTarget()
    const { address, port, hostKeySha256, identityFile } = value as Partial<WindowsSshEndpoint>
    if (typeof address !== 'string' || (isIP(address) === 0 && !/^[a-zA-Z0-9][a-zA-Z0-9.-]*$/u.test(address))
      || typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535
      || typeof hostKeySha256 !== 'string' || !/^SHA256:[A-Za-z0-9+/]{43}$/u.test(hostKeySha256)
      || typeof identityFile !== 'string' || !identityFile.trim() || /[\u0000-\u001f]/u.test(identityFile)) throw invalidWindowsTarget()
    targets.set(alias, Object.freeze({ address, port, hostKeySha256, identityFile: resolve(dirname(path), identityFile) }))
  }
  return targets
}

function invalidWindowsTarget(): EnvironmentError {
  return new EnvironmentError('WORKSPACE_EXECUTION_CONFIG', 'A configured Windows SSH alias needs an address, port, trusted host key fingerprint and identity file')
}

async function loadSshProvider(config: Config): Promise<SshExecutionProviders['ssh']> {
  if (process.platform !== 'win32') return loadProvider('ssh')
  const targets = await readWindowsSshTargets(config.windowsSshConfig, [config.administratorHost, config.memberHost])
  const { createWindowsSshProvider } = await import('./windows-ssh.js')
  return createWindowsSshProvider(targets)
}

export async function apply(ctx: Context, config: Config): Promise<void> {
  const deploymentAdministratorId = process.env.DSH_AUTH_DEPLOYMENT_ADMIN_ID
  if (deploymentAdministratorId === undefined) {
    throw new EnvironmentError('WORKSPACE_EXECUTION_CONFIG', 'The native deployment administrator id is required')
  }
  const history = ctx.get(sessionOwnershipKey) as SessionOwnershipReader | undefined
  if (history?.version !== 1 || typeof history.hasSessionHistory !== 'function') {
    throw new EnvironmentError('WORKSPACE_EXECUTION_CONFIG', 'Authoritative session history is unavailable')
  }
  validateConfig(config)
  const [ssh, fs, subprocess, sandbox, shell] = await Promise.all([
    loadSshProvider(config), loadProvider('fs'), loadProvider('subprocess'), loadProvider('sandbox'), loadProvider('shell'),
  ])
  const providers = { ssh, fs, subprocess, sandbox, shell }
  if (config.archiveDirectory !== undefined) {
    ctx.provide(memberHomeArchiveKey, createMemberHomeArchive(ctx, {
      accountId: deploymentAdministratorId, host: config.administratorHost, helper: config.helper, helperHash: config.helperHash,
      launch: config.nodeExecutable === undefined ? { kind: 'executable' } : { kind: 'node-script', node: config.nodeExecutable },
    }, config.archiveDirectory, providers, accountId =>
      (ctx.get(workspaceOwnershipKey) as WorkspaceOwnershipV1 | undefined)?.accountHome(accountId)))
  }
  ctx.provide(workspaceExecutionKey, createWorkspaceExecution(ctx, { ...config, deploymentAdministratorId }, history, providers,
    accountId => (ctx.get('userAuth') as { authorizeUser(id: string, capability: 'system.self.access'): { user: { id: string; username: string } } | undefined } | undefined)
    ?.authorizeUser(accountId, 'system.self.access')?.user))
}
