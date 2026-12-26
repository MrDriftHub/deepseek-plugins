import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { Service, type Context } from '@deepseek-ai/cordis'
import ssh2, { type ClientChannel, type PseudoTtyOptions, type SFTPWrapper, type Stats } from 'ssh2'
import type { SshDeployment } from '../deployment.js'

function quote(value: string) {
  if (value.includes('\0')) throw new Error('Invalid SSH argument')
  return "'" + value.replaceAll("'", "'\\''") + "'"
}

export class CommandFailure extends Error {
  constructor(readonly code: number | null, message: string) { super(message || 'SSH command failed') }
}

/** One connection and one fixed login for the entire account scope. No request replay. */
export class NativeConnection extends Service {
  private readonly client = new ssh2.Client()
  private readonly lifetime = new AbortController()
  readonly connectionSignal: AbortSignal = this.lifetime.signal
  private sftp?: SFTPWrapper
  private active = 0
  private readonly waiting = new Set<() => void>()

  constructor(ctx: Context, readonly workspace: string, readonly accountHome?: string) {
    super(ctx, 'ssh')
    this.client.on('error', error => this.lifetime.abort(error))
    this.client.on('close', () => this.lifetime.abort(new Error('SSH session closed')))
    ctx.effect(() => () => {
      this.lifetime.abort(new Error('SSH scope disposed'))
      this.client.end()
    })
  }

  async connect(endpoint: SshDeployment, username: string) {
    const privateKey = await readFile(username === 'root' ? endpoint.administratorKey : endpoint.memberKey)
    try {
      this.client.connect({
        host: endpoint.address, port: endpoint.port, username, privateKey,
        hostVerifier: (key: Buffer) => 'SHA256:' + createHash('sha256').update(key).digest('base64').replace(/=+$/, '') === endpoint.hostKeySha256,
        readyTimeout: 15000, keepaliveInterval: 10000, keepaliveCountMax: 3,
      })
      await once(this.client, 'ready', { signal: this.connectionSignal })
      this.sftp = await new Promise<SFTPWrapper>((resolve, reject) => {
        this.client.sftp((error, channel) => error ? reject(error) : resolve(channel))
      })
      this.sftp.on('error', (error: Error) => this.lifetime.abort(error))
      this.sftp.on('close', () => this.lifetime.abort(new Error('SFTP channel closed')))
    } finally { privateKey.fill(0) }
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
  async open(argv: readonly string[], cwd: string, signal?: AbortSignal, pty?: PseudoTtyOptions) {
    if (!cwd.startsWith('/') || !argv[0]) throw new Error('Expected an absolute SSH working directory and a command')
    const command = 'cd ' + quote(cwd) + ' && ' + (pty ? 'echo "$$" && ' : '') + 'exec ' + argv.map(quote).join(' ')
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
    let channel: ClientChannel
    try {
      channel = await new Promise<ClientChannel>((resolve, reject) => {
        this.client.exec(command, { pty }, (error, stream) => error ? reject(error) : resolve(stream))
      })
    } catch (error) { release(); throw error }
    channel.once('close', release)
    if (lifetime.aborted) { channel.close(); lifetime.throwIfAborted() }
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
