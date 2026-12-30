import { fileOperation } from '../commands/operations.js'
import { posix } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { openPrivilegedSshExecutionScope, type SshExecutionProviders, type SshExecutionScope } from '../scope.js'
import { providerForScope } from '../scope.js'
import { managedAccountsLock, managedHomeRetirementRoot } from './managed-accounts-lock.js'
import { assertAccountId, assertAccountUsername, usernameFor } from './policy.js'
import { EnvironmentError } from '../types.js'

/** Privileged command. Only the lifecycle consumer has the durable deletion proof. */
export const memberHomeArchiveKey = 'platform.memberHomeArchive'

export interface MemberHomeArchive {
  archive(accountId: string, revision: number, permit: () => void, signal: AbortSignal): Promise<string | null>
  purge(accountId: string, revision: number, digest: string, permit: () => void, signal: AbortSignal): Promise<void>
}

const digestPattern = /^[0-9a-f]{64}$/u
const common = [
  'set -eu',
  '[ "$(/usr/bin/id -u)" = 0 ] || exit 20',
  '[ ! -L "$1" ] && [ -d "$1" ] && [ "$(/usr/bin/realpath -e -- "$1")" = "$1" ] || exit 21',
  '[ "$(/usr/bin/stat -c "%u:%a" -- "$1")" = 0:700 ] || exit 21',
  'parent="$1"',
  'while [ -n "$parent" ]; do',
  '  [ "$(/usr/bin/stat -c "%u" -- "$parent")" = 0 ] || exit 21',
  '  mode=$(/usr/bin/stat -c "%a" -- "$parent")',
  '  [ "$(( 0$mode & 022 ))" = 0 ] || exit 21',
  '  parent="${parent%/*}"',
  'done',
  ...managedAccountsLock,
  'archive="$1/$2.tar.gz"',
  '[ ! -L "$archive" ] || exit 22',
  'if [ -e "$archive" ]; then [ -f "$archive" ] && [ "$(/usr/bin/stat -c "%u:%a" -- "$archive")" = 0:600 ] || exit 22; fi',
]

const homeBoundary = [
  '[ ! -L /home ] && [ "$(/usr/bin/realpath -e -- /home)" = /home ] && [ "$(/usr/bin/stat -c "%u" -- /home)" = 0 ] || exit 23',
  'mode=$(/usr/bin/stat -c "%a" -- /home)',
  '[ "$(( 0$mode & 022 ))" = 0 ] || exit 23',
  'no_mounts() {',
  '  /usr/bin/awk -v tree="$1" \'$5 == tree || index($5, tree "/") == 1 { found = 1 } END { if (found) exit 1 }\' /proc/self/mountinfo',
  '}',
  'private_root() {',
  '  [ ! -L "$1" ] && [ -d "$1" ] && [ "$(/usr/bin/realpath -e -- "$1")" = "$1" ] &&',
  '  [ "$(/usr/bin/stat -c "%u:%a" -- "$1")" = 0:700 ]',
  '}',
  'private_home() {',
  '  [ ! -L "$1" ] && [ -d "$1" ] && [ "$(/usr/bin/realpath -e -- "$1")" = "$1" ] &&',
  '  [ "$(/usr/bin/stat -c "%u:%a" -- "$1")" = "$2:700" ] && no_mounts "$1"',
  '}',
  'require_no_processes() {',
  '  for kind in -u -U; do',
  '    running=0',
  '    /usr/bin/pgrep "$kind" "$1" >/dev/null || running=$?',
  '    [ "$running" = 1 ] || exit 24',
  '  done',
  '}',
]

const archiveHome = [
  ...common,
  ...homeBoundary,
  'home="$5"',
  'user="$4"',
  'retired=' + managedHomeRetirementRoot,
  'job="$retired/$2"',
  'retired_home="$job/$3"',
  'marker="$retired/$3.deleted"',
  'mark_deleted() {',
  '  if [ ! -e "$retired" ]; then /usr/bin/mkdir -m 0700 -- "$retired"; fi',
  '  private_root "$retired" && no_mounts "$retired" || exit 23',
  '  if [ ! -e "$marker" ] && [ ! -L "$marker" ]; then /usr/bin/mkdir -m 0700 -- "$marker"; fi',
  '  private_root "$marker" || exit 23',
  '  /usr/bin/sync -f -- /home',
  '}',
  'if [ -e "$retired" ] || [ -L "$retired" ]; then private_root "$retired" && no_mounts "$retired" || exit 23; fi',
  'if [ -e "$job" ] || [ -L "$job" ]; then private_root "$job" && no_mounts "$job" || exit 23; fi',
  'present=no',
  'if entry=$(/usr/bin/getent passwd "$user"); then',
  '  present=yes',
  '  uid=$(/usr/bin/id -u "$user")',
  '  [ "$uid" != 0 ] && [ "$(printf "%s\\n" "$entry" | /usr/bin/cut -d: -f6)" = "$home" ] || exit 23',
  '  if [ -e "$home" ] || [ -L "$home" ]; then',
  '    [ ! -e "$archive" ] && [ ! -e "$retired_home" ] && [ ! -L "$retired_home" ] || exit 23',
  '    private_home "$home" "$uid" || exit 23',
  // Deny new logins before moving the home, including after an interrupted archive.
  '    if [ -n "$manager" ]; then "$manager" suspend "$user" "$home"; fi',
  '    mark_deleted',
  '    require_no_processes "$uid"',
  '    if [ ! -e "$job" ]; then /usr/bin/mkdir -m 0700 -- "$job"; fi',
  '    private_root "$retired" && private_root "$job" && no_mounts "$job" || exit 23',
  '    [ "$(/usr/bin/stat -c "%d" -- "$home")" = "$(/usr/bin/stat -c "%d" -- "$job")" ] || exit 23',
  // Atomic rename preserves metadata and refuses to copy across a filesystem boundary.
  '    /usr/bin/python3 -I -B -c \'import os,sys; os.rename(sys.argv[1],sys.argv[2])\' "$home" "$retired_home"',
  '    /usr/bin/sync -f -- /home',
  '  elif [ -n "$manager" ] && [ ! -e "$archive" ] && [ ! -e "$retired_home" ] && [ ! -L "$retired_home" ]; then',
  '    require_no_processes "$uid"',
  '    "$manager" discard-pending "$user" "$home"',
  '    mark_deleted',
  '    printf "%s\n" absent; exit 0',
  '  else',
  '    private_home "$retired_home" "$uid" || exit 23',
  '    mark_deleted',
  '  fi',
  '  private_home "$retired_home" "$uid" || exit 23',
  // The guard releases only its recorded empty inode after the atomic move.
  '  if [ -f /run/dsh-rag-guard/enabled ] && [ -d "$retired_home/.rag" ]; then',
  '    receipt="/run/dsh-rag-guard/home-$(/usr/bin/stat -c "%d-%i" -- "$retired_home")"',
  '    if [ -f "$receipt" ] && [ "$(cat "$receipt")" = "$(/usr/bin/stat -c "%d:%i" -- "$retired_home/.rag")" ]; then',
  '      n=0; while [ -d "$retired_home/.rag" ]; do n=$((n+1)); [ "$n" -le 50 ] || exit 23; sleep 0.2; done',
  '    fi',
  '  fi',
  // Check after the path fence so a late SSH child cannot modify the snapshot.
  '  require_no_processes "$uid"',
  '  if [ ! -e "$archive" ]; then',
  '    staged=$(/usr/bin/mktemp -- "$1/.dsh-home-XXXXXXXX")',
  '    trap \'/usr/bin/rm -f -- "$staged"\' EXIT',
  '    /usr/bin/tar --one-file-system --acls --xattrs --numeric-owner -C "$job" -czf "$staged" -- "$3"',
  '    /usr/bin/tar -tzf "$staged" >/dev/null',
  '    /usr/bin/sync -- "$staged"',
  '    /usr/bin/ln -T -- "$staged" "$archive"',
  '    /usr/bin/sync -f -- "$1"',
  '  fi',
  'else',
  '  [ "$?" = 2 ] || exit 23',
  '  [ ! -e "$home" ] && [ ! -L "$home" ] || exit 23',
  '  if [ ! -e "$archive" ]; then',
  '    [ ! -e "$retired_home" ] && [ ! -L "$retired_home" ] || exit 23',
  '    mark_deleted',
  '    printf "%s\\n" absent; exit 0',
  '  fi',
  '  mark_deleted',
  'fi',
  // Revalidate the published file on retries. A published archive is never replaced.
  '/usr/bin/tar -tzf "$archive" >/dev/null',
  'digest=$(/usr/bin/sha256sum -- "$archive")',
  'if [ "$present" = yes ]; then',
  '  require_no_processes "$uid"',
  '  if [ -n "$manager" ]; then "$manager" retire "$user" "$home"; else /usr/sbin/userdel -- "$user"; fi',
  'fi',
  'if [ -e "$retired_home" ] || [ -L "$retired_home" ]; then',
  '  private_root "$job" && no_mounts "$job" || exit 23',
  '  retired_uid=$(/usr/bin/stat -c "%u" -- "$retired_home")',
  '  [ "$retired_uid" != 0 ] && private_home "$retired_home" "$retired_uid" || exit 23',
  '  require_no_processes "$retired_uid"',
  '  /usr/bin/rm -rf --one-file-system -- "$retired_home"',
  'fi',
  'if [ -d "$job" ]; then /usr/bin/rmdir -- "$job"; fi',
  '/usr/bin/sync -f -- /home',
  'printf "%s\\n" "${digest%% *}"',
].join('\n')

const purgeHome = [
  ...common,
  '[ -e "$archive" ] || exit 0',
  'digest=$(/usr/bin/sha256sum -- "$archive")',
  '[ "${digest%% *}" = "$3" ] || exit 22',
  '/usr/bin/rm -- "$archive"',
  '/usr/bin/sync -f -- "$1"',
].join('\n')

export function createMemberHomeArchive(
  owner: Context, deploymentAdministratorId: string, archiveDirectory: string, providers: SshExecutionProviders,
  accountHome: (accountId: string) => string | undefined,
): MemberHomeArchive {
  const administratorId = assertAccountId(deploymentAdministratorId)
  if (!posix.isAbsolute(archiveDirectory) || posix.normalize(archiveDirectory) !== archiveDirectory
    || /[\x00-\x1f]/u.test(archiveDirectory) || ['/', '/home', '/root'].some(path =>
      archiveDirectory === path || (path !== '/' && archiveDirectory.startsWith(path + '/')),
    )) throw new EnvironmentError('ARCHIVE_DIRECTORY_INVALID', 'Use a dedicated absolute Linux archive directory')

  const archiveName = (id: string, revision: number) => {
    if (assertAccountId(id) === administratorId || !Number.isSafeInteger(revision) || revision < 1) {
      throw new EnvironmentError('ARCHIVE_ACCOUNT_INVALID', 'Only verified member deletions can archive a home')
    }
    return id + '-' + revision
  }

  async function execute(
    script: string, args: readonly string[], permit: () => void, signal: AbortSignal,
  ): Promise<string> {
    signal.throwIfAborted()
    permit()
    let scope: SshExecutionScope | undefined
    try {
      scope = await openPrivilegedSshExecutionScope(owner,
        { accountId: administratorId, username: 'root', kind: 'deployment-administrator' }, providers)
      signal.throwIfAborted()
      permit()
      const process = providerForScope(scope, 'subprocess').spawn({
        argv: fileOperation(['/bin/sh', '-c', script, 'dsh-home-archive', archiveDirectory, ...args], undefined),
        cwd: '/', signal, graceMs: 1000,
        stdio: { stdin: 'ignore', stdout: { maxBytes: 4096 }, stderr: { maxBytes: 4096 } },
      })
      const result = await process.done
      signal.throwIfAborted()
      if (result.exitCode !== 0) throw new EnvironmentError('ARCHIVE_COMMAND_INCOMPLETE', 'The Linux account archive could not be completed')
      const output = process.collected.stdout?.readFrom(0)
      if (output?.lossy !== false) throw new EnvironmentError('ARCHIVE_RECEIPT_INVALID', 'The home archive receipt could not be verified')
      return output.text.trim()
    } finally { await scope?.dispose() }
  }

  return Object.freeze({
    async archive(accountId: string, revision: number, permit: () => void, signal: AbortSignal) {
      const name = archiveName(accountId, revision)
      const home = accountHome(accountId)
      if (home === undefined || !home.startsWith('/home/') || home !== '/home/' + assertAccountUsername(home.slice(6))
        || home === '/home/root') throw new EnvironmentError('ARCHIVE_ACCOUNT_INVALID', 'The durable account home could not be verified')
      const outcome = await execute(archiveHome, [name, accountId, usernameFor(accountId), home], permit, signal)
      if (outcome === 'absent') return null
      if (!digestPattern.test(outcome)) throw new EnvironmentError('ARCHIVE_RECEIPT_INVALID', 'The home archive receipt could not be verified')
      return outcome
    },
    async purge(accountId: string, revision: number, digest: string, permit: () => void, signal: AbortSignal) {
      const name = archiveName(accountId, revision)
      if (!digestPattern.test(digest)) throw new EnvironmentError('ARCHIVE_RECEIPT_INVALID', 'The home archive receipt could not be verified')
      await execute(purgeHome, [name, digest], permit, signal)
    },
  })
}
