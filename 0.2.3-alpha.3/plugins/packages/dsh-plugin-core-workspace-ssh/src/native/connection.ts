import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { Service, type Context } from '@deepseek-ai/cordis'
import ssh2, { type ClientChannel, type PseudoTtyOptions, type SFTPWrapper, type Stats } from 'ssh2'
import type { SshDeployment } from '../deployment.js'
import { bindSandbox } from './sandbox.js'

function quote(value: string) {
  if (value.includes('\0')) throw new Error('Invalid SSH argument')
  return "'" + value.replaceAll("'", "'\\''") + "'"
}

export class CommandFailure extends Error {
  constructor(readonly code: number | null, message: string) { super(message || 'SSH command failed') }
}

interface ProcessOptions {
  graceMs: number
  inputBytes?: number
}

// The only wrappers that may precede the account launcher. No operator-provided
// shell, executable path, environment or cwd is accepted by this wrapper.
function supervised(command: readonly string[], options: ProcessOptions) {
  const { inputBytes, graceMs } = options
  if (!Number.isFinite(graceMs) || (inputBytes !== undefined && (!Number.isSafeInteger(inputBytes) || inputBytes < 0))) {
    throw new Error('Invalid SSH process settings')
  }
  const child = inputBytes === undefined ? command : inputBytes
    ? ['/bin/sh', '-c', 'n=$1; shift; /usr/bin/head -c "$n" | "$@"', 'stdin', String(inputBytes), ...command]
    : ['/bin/sh', '-c', 'exec "$@" </dev/null', 'stdin', ...command]
  return ['/usr/bin/setpriv', '--nnp', '--pdeathsig', 'TERM', '--', '/usr/bin/timeout',
    '-k', Math.max(0.1, graceMs / 1000) + 's', '0', ...child]
}

/** Authenticate the account independently. Only a bound sandbox may use the private setup connection. */
export class NativeConnection extends Service {
  readonly #client = new ssh2.Client()
  #setup?: ssh2.Client
  #setupReady?: Promise<ssh2.Client>
  #deployment?: SshDeployment
  #login?: { name: string, home: string, ids: string }
  private readonly lifetime = new AbortController()
  readonly connectionSignal: AbortSignal = this.lifetime.signal
  private sftp?: SFTPWrapper
  private active = 0
  private readonly waiting = new Set<() => void>()

  constructor(ctx: Context, readonly workspace: string, readonly accountHome: string | undefined) {
    super(ctx, 'ssh')
    // Cordis proxies service methods. Keep private SSH transports on the original instance.
    this.connect = this.connect.bind(this)
    this.open = this.open.bind(this)
    ctx.effect(() => () => {
      this.lifetime.abort(new Error('SSH scope disposed'))
      this.#client.end()
      if (this.#setup !== this.#client) this.#setup?.end()
    })
  }

  async #authenticate(client: ssh2.Client, endpoint: SshDeployment, username: string) {
    // Failure of the separate command bootstrap cannot revoke an authenticated file channel.
    client.on('error', error => { if (client === this.#client) this.lifetime.abort(error) })
    client.on('close', () => {
      if (client === this.#client) this.lifetime.abort(new Error('SSH session closed'))
      else if (client === this.#setup) { this.#setup = undefined; this.#setupReady = undefined }
    })
    const privateKey = await readFile(username === 'root' ? endpoint.administratorKey : endpoint.memberKey)
    try {
      this.connectionSignal.throwIfAborted()
      client.connect({
        host: endpoint.address, port: endpoint.port, username, privateKey,
        hostVerifier: (key: Buffer) => 'SHA256:' + createHash('sha256').update(key).digest('base64').replace(/=+$/, '') === endpoint.hostKeySha256,
        readyTimeout: 15000, keepaliveInterval: 10000, keepaliveCountMax: 3,
      })
      // Sequential context probes send small SSH frames. Do not hold one
      // while waiting for an acknowledgement of the previous frame.
      client.setNoDelay(true)
      await once(client, 'ready', { signal: this.connectionSignal })
    } finally { privateKey.fill(0) }
  }

  async connect(endpoint: SshDeployment, username: string) {
    if (this.#login || (username !== 'root' && !/^u_[0-9a-f]{12}$/.test(username))) throw new Error('Invalid SSH login')
    await this.#authenticate(this.#client, endpoint, username)
    // These channels use the same authenticated login. Publish neither until
    // both the SFTP handshake and the identity/home checks have succeeded.
    const ready = new Promise<SFTPWrapper>((resolve, reject) => {
      this.#client.sftp((error, channel) => {
        if (error) return reject(error)
        channel.on('error', (error: Error) => this.lifetime.abort(error))
        channel.on('close', () => this.lifetime.abort(new Error('SFTP channel closed')))
        resolve(channel)
      })
    })
    const home = this.accountHome ?? '/root'
    const identity = this.capture(['/usr/bin/python3', '-I', '-B', '-c', [
      'import os, pwd, stat, sys',
      'user = pwd.getpwuid(os.getuid())',
      'if [user.pw_name, user.pw_dir] != sys.argv[1:] or user.pw_gid != os.getgid(): sys.exit(1)',
      'home = os.lstat(user.pw_dir)',
      'if not stat.S_ISDIR(home.st_mode) or os.path.realpath(user.pw_dir) != user.pw_dir: sys.exit(1)',
      'if (home.st_uid,home.st_gid,stat.S_IMODE(home.st_mode)) != (user.pw_uid,user.pw_gid,0o700): sys.exit(1)',
      'print(str(os.getuid())+":"+str(os.getgid()))',
    ].join('\n'), username, home], undefined, undefined, 128)
    const [sftp, result] = await Promise.all([ready, identity])
    this.connectionSignal.throwIfAborted()
    const ids = result.toString().trim()
    if (username === 'root' ? ids !== '0:0' || home !== '/root' : !/^[1-9]\d*:[1-9]\d*$/.test(ids)) {
      throw new Error('SSH account identity mismatch')
    }
    this.sftp = sftp
    this.#login = Object.freeze({ name: username, home, ids })
    this.#deployment = endpoint
  }

  // Account files and login checks use only the authenticated account channel.
  // Open the privileged transport lazily, only for the fixed sandbox program.
  async #prepareCommand() {
    if (!this.#deployment || !this.#login) throw new Error('SSH login unavailable')
    if (this.#login.name === 'root') throw new Error('Root command refused')
    const client = this.#setup = new ssh2.Client()
    try {
      await this.#authenticate(client, this.#deployment, 'root')
      return client
    } catch (error) {
      client.end()
      throw error
    }
  }

  private async transfer<T>(signal: AbortSignal | undefined, start: (
    sftp: SFTPWrapper, callback: (error: Error | undefined, value: T) => void,
  ) => void): Promise<T> {
    const sftp = this.sftp
    if (!sftp) throw new Error('SFTP session unavailable')
    const life = AbortSignal.any([this.connectionSignal, AbortSignal.timeout(30000), ...signal ? [signal] : []])
    life.throwIfAborted()
    return new Promise((resolve, reject) => {
      const cancel = () => reject(life.reason)
      life.addEventListener('abort', cancel, { once: true })
      start(sftp, (error, value) => {
        life.removeEventListener('abort', cancel)
        if (error) reject(error)
        else resolve(value)
      })
    })
  }

  // OpenSSH REALPATH requires an existing path. Only SSH_FX_NO_SUCH_FILE
  // justifies resolving a new destination via realpath -m.
  async realpath(path: string, signal?: AbortSignal): Promise<string | undefined> {
    try {
      const resolved = await this.transfer<string>(signal, (sftp, done) => sftp.realpath(path, done))
      if (!resolved?.startsWith('/') || resolved.includes('\0')) throw new Error('Invalid SFTP realpath')
      return resolved
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 2) return undefined
      throw error
    }
  }

  // REALPATH alone cannot distinguish an absent leaf from a dangling link.
  // Never treat a denied lookup, a closed channel or a timeout as a miss.
  async lstat(path: string, signal?: AbortSignal): Promise<Stats | undefined> {
    try {
      const info = await this.transfer<Stats>(signal, (sftp, done) => sftp.lstat(path, done))
      if (!info) throw new Error('Invalid SFTP attributes')
      return info
    } catch (error) {
      signal?.throwIfAborted()
      this.connectionSignal.throwIfAborted()
      if (error instanceof Error && 'code' in error && error.code === 2) return undefined
      throw error
    }
  }

  // Spill files have no user-selected destination. Create exclusively over
  // the account SFTP channel and return only a complete, private file.
  async storeOutput(localPath: string, size: number, signal: AbortSignal) {
    const sftp = this.sftp
    if (!sftp) throw new Error('SFTP session unavailable')
    const life = AbortSignal.any([signal, this.connectionSignal, AbortSignal.timeout(30000)])
    life.throwIfAborted()
    const path = '/tmp/shell-output.' + randomUUID()
    const stream = sftp.createWriteStream(path, { flags: 'wx', mode: 0o600 })
    let created = false
    stream.once('open', () => { created = true })
    try {
      await pipeline(createReadStream(localPath), stream, { signal: life })
      life.throwIfAborted()
      const file = await this.transfer<Stats>(life, (sftp, done) => sftp.lstat(path, done))
      if (!file.isFile() || file.size !== size || (file.mode & 0o077)) throw new Error('Invalid SSH output file')
      return path
    } catch (error) {
      if (created) sftp.unlink(path, () => {})
      throw error
    }
  }

  // Reserve one SFTP session and leave room for closing SSH channels.
  async open(argv: readonly string[], cwd: string, signal?: AbortSignal, pty?: PseudoTtyOptions, process?: ProcessOptions) {
    if (!cwd.startsWith('/') || !argv[0]) throw new Error('Expected an absolute SSH working directory and a command')
    const sandbox = this.#login && bindSandbox([...argv], this.#login, cwd)
    signal?.throwIfAborted()
    const transport = sandbox ? await (this.#setupReady ??= this.#prepareCommand()) : this.#client
    // Keep fixed account maintenance operations separate from member commands.
    let child: readonly string[] = sandbox ?? (this.#login?.name === 'root'
      ? ['/usr/bin/setpriv', '--bounding-set=-sys_admin', '--inh-caps=-sys_admin', '--ambient-caps=-sys_admin', '--nnp', '--', ...argv]
      : argv)
    if (process) child = supervised(child, process)
    const command = 'cd ' + quote(sandbox ? '/' : cwd) + ' && ' + (pty ? 'echo "$$" && ' : '') + 'exec ' + child.map(quote).join(' ')
    const lifetime = signal ? AbortSignal.any([signal, this.connectionSignal]) : this.connectionSignal
    lifetime.throwIfAborted()
    while (this.active >= 8) {
      await new Promise<void>((resolve, reject) => {
        const wake = () => { lifetime.removeEventListener('abort', cancel); this.waiting.delete(wake); resolve() }
        const cancel = () => { reject(lifetime.reason); wake() }
        lifetime.addEventListener('abort', cancel, { once: true })
        this.waiting.add(wake)
      })
      lifetime.throwIfAborted()
    }
    this.active++
    const release = () => { this.active--; this.waiting.values().next().value?.() }
    const discard = (stream: ClientChannel) => {
      stream.on('error', () => {}) // No consumer owns a cancelled channel.
      stream.close()
    }
    const channel = await new Promise<ClientChannel>((resolve, reject) => {
      // ssh2 cannot cancel a pending exec. Unblock the caller now, but keep
      // the slot reserved until exec fails or the late channel actually closes.
      const cancel = () => reject(lifetime.reason)
      const failed = (error: unknown) => {
        lifetime.removeEventListener('abort', cancel)
        release()
        reject(error)
      }
      lifetime.addEventListener('abort', cancel, { once: true })
      try {
        transport.exec(command, { pty }, (error, stream) => {
          if (error) return failed(error)
          lifetime.removeEventListener('abort', cancel)
          stream.once('close', release)
          if (lifetime.aborted) discard(stream)
          else resolve(stream)
        })
      } catch (error) { failed(error) }
    })
    if (lifetime.aborted) { discard(channel); lifetime.throwIfAborted() }
    return channel
  }

  /** Short, trusted system commands only. Binary payloads travel on stdin, never in argv. */
  async capture(argv: readonly string[], signal?: AbortSignal, input?: Uint8Array, limit = 16 * 1024 * 1024) {
    const life = AbortSignal.any([this.connectionSignal, AbortSignal.timeout(30000), ...signal ? [signal] : []])
    const channel = await this.open(argv, '/', life)
    const bytes: Buffer[] = []
    let count = 0, stderr = ''
    const abort = () => { channel.signal('TERM'); channel.close() }
    life.addEventListener('abort', abort, { once: true })
    try {
      channel.on('data', (part: Buffer) => {
        count += part.length
        if (count > limit) channel.close()
        else bytes.push(part)
      })
      channel.stderr.on('data', chunk => { if (stderr.length < 4096) stderr += chunk })
      const closed = once(channel, 'close')
      if (input?.length) channel.write(input)
      const [code] = await closed
      life.throwIfAborted()
      if (count > limit) throw new CommandFailure(74, 'SSH response exceeds the byte limit')
      if (code !== 0) throw new CommandFailure(code, stderr.trim())
      return Buffer.concat(bytes)
    } finally {
      life.removeEventListener('abort', abort)
    }
  }
}

export function connection(ctx: Context): NativeConnection {
  const service = ctx.get('ssh')
  if (!(service instanceof NativeConnection)) throw new Error('Native SSH account scope is missing')
  return service
}
