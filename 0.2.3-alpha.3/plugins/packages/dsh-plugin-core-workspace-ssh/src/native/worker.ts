/** Private subprocess world for the official Web PTC runtime. It never executes tool commands. */
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import { SandboxProvider, SandboxUnavailableError, type ConfinedArgv, type SandboxPolicy } from '@deepseek-ai/dsh-sandbox'
import { SUBPROCESS_CONTROL_ENV } from '@deepseek-ai/dsh-subprocess/control'
import type { SubprocessSpawnSpec } from '@deepseek-ai/dsh-subprocess'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import { grantArgs, launcherPath, probe } from '@deepseek-ai/node-addon-system/landlock-run'
import { filterSource } from './sandbox.js'

export const name = 'account-ptc-worker'

const offline = filterSource(['socket', 'connect', 'bind', 'listen', 'kill', 'pidfd_send_signal', 'unshare', 'setns']) +
  '\nos.execv(sys.argv[1], sys.argv[1:])'

const entry = new URL(import.meta.resolve('@deepseek-ai/dsh-ptc-runtime-node'))
const script = realpathSync(fileURLToPath(new URL('./process.js', entry)))
const manifest = realpathSync(fileURLToPath(new URL('../package.json', entry)))
const readOnlyCalls = new WeakSet<readonly string[]>()

function checkInvocation(argv: readonly string[]) {
  const [binary, heap, flag, bootstrap, size] = argv
  if (argv.length !== 5 || realpathSync(binary) !== realpathSync(process.execPath) ||
    !/^--max-old-space-size=\d+$/.test(heap) || flag !== '--experimental-vm-modules' ||
    realpathSync(bootstrap) !== script || !/^\d+$/.test(size)) {
    throw new Error('The isolated worker only accepts the installed Node PTC runtime')
  }
  return { binary: realpathSync(binary), bootstrap: realpathSync(bootstrap), heap, flag, size }
}

class WorkerSandbox extends SandboxProvider {
  async confine(argv: readonly string[], policy: SandboxPolicy, signal?: AbortSignal): Promise<ConfinedArgv> {
    signal?.throwIfAborted()
    checkInvocation(argv)
    if (!available()) throw new SandboxUnavailableError(policy.mode, 'Web PTC requires Linux Landlock and python3-seccomp')
    // The subprocess provider constructs the actual fence after allocating a private cwd.
    const confined = [...argv]
    if (policy.mode === 'read-only') readOnlyCalls.add(confined)
    return {
      argv: confined, enforcement: 'full', denialSignatures: ['Permission denied', 'ERR_ACCESS_DENIED'],
      runnerFailureRules: [{ fatalSignatures: ['landlock-run:', 'No module named \'seccomp\''] }],
    }
  }
}

let supported: boolean | undefined
function available() {
  return supported ??= process.platform === 'linux' && existsSync('/usr/bin/python3') && probe() === 'full'
}

class WorkerProcess extends LocalSubprocessRuntime {
  override spawn(spec: SubprocessSpawnSpec) {
    if (spec.stdio.control !== 'pipe' || !available()) throw new Error('Isolated Web PTC worker unavailable')
    const { binary, bootstrap, heap, flag, size } = checkInvocation(spec.argv)
    const scratch = mkdtempSync('/tmp/ptc-')
    const cleanup = () => rmSync(scratch, { recursive: true, force: true })
    try {
      // A remote root (including /root or /tmp) never becomes a Web grant. Even
      // an unrestricted SSH session receives only a fresh scratch directory here.
      const frozen = readOnlyCalls.has(spec.argv)
      const readOnly = [binary, bootstrap, manifest, '/usr/lib', '/etc/ld.so.cache', '/dev/null'].filter(path => existsSync(path))
      const grants = grantArgs(frozen ? { readOnly: [...readOnly, scratch] } : { readOnly, readWrite: [scratch] })
      const argv = ['/usr/bin/env', '-i', SUBPROCESS_CONTROL_ENV + '=pipe', 'HOME=' + scratch, 'TMPDIR=' + scratch, 'LANG=C.UTF-8', 'OPENSSL_CONF=/dev/null',
        '/usr/bin/python3', '-I', '-B', '-c', offline, launcherPath(), ...grants, '--',
        binary, heap, flag, '--permission', '--allow-fs-read=/proc/self/cwd', '--allow-fs-read=' + bootstrap, '--allow-fs-read=' + manifest, '--allow-fs-read=' + scratch,
        ...frozen ? [] : ['--allow-fs-write=' + scratch], bootstrap, size]
      const child = super.spawn({ ...spec, argv, cwd: scratch })
      void child.done.then(cleanup, cleanup).catch(error => this.ctx.logger.error('PTC cleanup failed', error))
      return child
    } catch (error) { cleanup(); throw error }
  }

  override async spawnTerminal(): Promise<never> { throw new Error('No Web terminals in PTC') }
}

export function apply(ctx: Context) {
  new WorkerSandbox(ctx)
  new WorkerProcess(ctx)
}
