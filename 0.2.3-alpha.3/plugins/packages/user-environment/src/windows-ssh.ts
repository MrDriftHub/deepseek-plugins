/** Account-scoped SSH channels for Windows hosts using the official Debian helper. */
import { createHash, timingSafeEqual } from 'node:crypto'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createConnection, type Socket } from 'node:net'
import { posix } from 'node:path'
import { connect as connectTls, type TLSSocket } from 'node:tls'
import { Service, type Context } from '@deepseek-ai/cordis'
import type { Config as OfficialSshConfig } from '@deepseek-ai/dsh-ssh'
import { RemoteOperationError, SshRpcPeer, SSH_PROTOCOL_VERSION } from '@deepseek-ai/dsh-ssh/protocol'
import { helloSchema, streamEndpointSchema, type SshStreamEndpoint } from '@deepseek-ai/dsh-ssh/schemas'
import ssh2, { type Client, type ClientChannel } from 'ssh2'
import { z } from 'zod'
import type { SshExecutionProviders } from './central-execution.js'

export interface WindowsSshEndpoint {
  readonly address: string
  readonly port: number
  readonly hostKeySha256: string
  readonly identityFile: string
}

type ScopeConfig = Pick<OfficialSshConfig, 'host' | 'helper' | 'helperHash' | 'launch' | 'workspace'>
type Hello = z.infer<typeof helloSchema>
type ChannelCallback = (error: Error | undefined, channel: ClientChannel) => void

const requestTimeoutMs = 30_000
const leaseMs = 30_000
const disconnectTimeoutMs = 2_000
const closeResult = z.null()
const terminalProbeWindowMs = 2_000
const maxTerminalProbes = 32
const rawResult = z.unknown()

type TerminalProbe = { value: unknown } | { missing: string }

interface TerminalProbes {
  readonly expires: number
  readonly callers: WeakSet<AbortSignal>
  readonly results: Map<string, TerminalProbe>
}

function quoteRemote(value: string): string {
  if (!value.startsWith('/') || value.includes('\0')) throw new Error('SSH helper requires an absolute remote path')
  return `'${value.replaceAll("'", "'\\''")}'`
}

function hostKeyVerifier(fingerprint: string): (key: Buffer) => boolean {
  if (!/^SHA256:[A-Za-z0-9+/]{43}$/u.test(fingerprint)) throw new Error('Invalid configured SSH host key fingerprint')
  const expected = Buffer.from(fingerprint.slice(7), 'base64')
  if (`SHA256:${expected.toString('base64').slice(0, -1)}` !== fingerprint) {
    throw new Error('Invalid configured SSH host key fingerprint')
  }
  return key => Buffer.isBuffer(key) && timingSafeEqual(expected, createHash('sha256').update(key).digest())
}

/** One private connection per execution scope, with no operation replay after a disconnect. */
class WindowsSshConnection extends Service {
  readonly ready: Promise<Hello>
  private readonly client = new ssh2.Client()
  private readonly lifetime = new AbortController()
  private readonly streams = new Set<ClientChannel | TLSSocket>()
  private socket?: Socket
  private disconnected?: Promise<void>
  private rpc?: SshRpcPeer
  private hello?: Hello
  private heartbeat?: NodeJS.Timeout
  private failure?: Error
  private disposal?: Promise<void>
  private terminalProbes?: TerminalProbes
  private closing = false

  constructor(ctx: Context, private readonly config: ScopeConfig, endpoint: WindowsSshEndpoint, username: string) {
    super(ctx, 'ssh')
    this.ready = this.start(endpoint, username).catch((error: unknown) => {
      this.fail(error instanceof Error ? error : new Error('SSH connection setup failed'))
      throw error
    })
    ctx.effect(() => () => this.dispose(), 'Windows SSH execution scope')
  }

  get connectionSignal(): AbortSignal { return this.lifetime.signal }

  get ptcLaunch(): { kind: 'embedded'; executable: string } | { kind: 'node-script'; executable: string; bootstrapPath: string } {
    this.lifetime.signal.throwIfAborted()
    if (this.hello === undefined) throw new Error('SSH helper is not ready')
    const { launch } = this.config
    if (launch.kind === 'executable') return { kind: 'embedded', executable: this.hello.executable }
    if (launch.bootstrapPath === undefined) throw new Error('SSH PTC requires a verified bootstrapPath and bootstrapHash')
    return { kind: 'node-script', executable: this.hello.executable, bootstrapPath: launch.bootstrapPath }
  }

  async request<T>(method: string, params: unknown, result: z.ZodType<T>, signal?: AbortSignal, wait = false): Promise<T> {
    this.lifetime.signal.throwIfAborted()
    await this.ready
    const deadline = this.requestSignal(signal, !wait)
    deadline.throwIfAborted()
    const rpc = this.rpc!
    const probe = signal === undefined || wait ? undefined : this.terminalProbeKey(method, params, signal)
    if (probe === undefined) return rpc.request(method, params, result, deadline)

    // The browser discovers shells, then the native create endpoint rechecks the same list.
    // Reuse only recent discovery reads on this authenticated helper connection.
    const { key, batch } = probe
    const previous = batch.results.get(key)
    if (previous !== undefined) {
      if ('missing' in previous) throw new RemoteOperationError(previous.missing, 'SUBPROCESS_EXECUTABLE_NOT_FOUND')
      return result.parse(previous.value)
    }
    const remember = (entry: TerminalProbe) => {
      if (!deadline.aborted && performance.now() < batch.expires && batch.results.size < maxTerminalProbes) {
        batch.results.set(key, entry)
      }
    }
    try {
      const value = await rpc.request(method, params, rawResult, deadline)
      deadline.throwIfAborted()
      const verified = result.parse(value)
      remember({ value })
      return verified
    } catch (error) {
      if (method === 'executable' && error instanceof RemoteOperationError && error.code === 'SUBPROCESS_EXECUTABLE_NOT_FOUND') {
        remember({ missing: error.message })
      }
      throw error
    }
  }

  private terminalProbeKey(method: string, params: unknown, signal: AbortSignal): { key: string; batch: TerminalProbes } | undefined {
    const now = performance.now()
    let batch = this.terminalProbes
    if (method === 'terminal.environment') {
      if (batch === undefined || now >= batch.expires) {
        this.terminalProbes = batch = { expires: now + terminalProbeWindowMs, callers: new WeakSet(), results: new Map() }
      }
      batch.callers.add(signal)
      return { key: method, batch }
    }
    if (method !== 'executable' || batch === undefined || now >= batch.expires || !batch.callers.has(signal)
      || params === null || typeof params !== 'object') return
    const args = params as { command?: unknown; env?: unknown }
    if (typeof args.command === 'string' && args.env === undefined) return { key: `executable:${args.command}`, batch }
  }

  async connectStream(endpoint: SshStreamEndpoint, signal?: AbortSignal): Promise<Socket> {
    this.lifetime.signal.throwIfAborted()
    const hello = await this.ready
    const { path, capability } = streamEndpointSchema.parse(endpoint)
    if (!path.startsWith(`${hello.root}/`) || posix.normalize(path) !== path || /[:\r\n]/u.test(path)) {
      throw new Error('SSH helper returned an invalid stream path')
    }
    const deadline = this.requestSignal(signal)
    const channel = await this.openChannel(callback => this.client.openssh_forwardOutStreamLocal(path, callback), deadline)
    try {
      const stream = this.track(connectTls({
        socket: channel,
        minVersion: 'TLSv1.2',
        maxVersion: 'TLSv1.2',
        ciphers: 'PSK-AES256-GCM-SHA384',
        rejectUnauthorized: true,
        pskCallback: () => ({ psk: Buffer.from(capability, 'hex'), identity: 'dsh-stream' }),
        // The helper authenticates this byte stream using its separately delivered one-use key.
        checkServerIdentity: () => undefined,
      }))
      const cancellation = this.requestSignal(signal, false)
      const cancel = (): void => { stream.destroy() }
      cancellation.addEventListener('abort', cancel, { once: true })
      stream.once('close', () => {
        cancellation.removeEventListener('abort', cancel)
        channel.destroy()
      })
      try {
        await this.waitFor(stream, 'secureConnect', deadline)
        stream.disableRenegotiation()
        stream.pause()
        return stream
      } catch (error) {
        stream.destroy()
        throw error
      }
    } catch (error) {
      channel.destroy()
      throw error
    }
  }

  dispose(): Promise<void> {
    return this.disposal ??= this.disposeOnce()
  }

  private async disposeOnce(): Promise<void> {
    this.closing = true
    this.lifetime.abort(new Error('SSH connection is closing'))
    clearInterval(this.heartbeat)
    try {
      await this.ready.catch(() => {})
      if (this.failure === undefined) {
        await this.rpc?.request('close', {}, closeResult, AbortSignal.timeout(requestTimeoutMs))
      }
    } finally {
      this.rpc?.close()
      this.closeStreams()
      const force = setTimeout(() => this.socket?.destroy(), disconnectTimeoutMs)
      force.unref()
      try {
        this.client.end()
        await this.disconnected
      } finally { clearTimeout(force) }
    }
  }

  private requestSignal(signal?: AbortSignal, bounded = true): AbortSignal {
    const signals = [this.lifetime.signal]
    if (signal !== undefined) signals.push(signal)
    if (bounded) signals.push(AbortSignal.timeout(requestTimeoutMs))
    return AbortSignal.any(signals)
  }

  private async waitFor(target: Client | TLSSocket, ready: 'ready' | 'secureConnect', signal: AbortSignal): Promise<void> {
    // Cancel the competing event wait as soon as either event arrives.
    const waiting = new AbortController()
    const options = { signal: AbortSignal.any([signal, waiting.signal]) }
    try {
      await Promise.race([
        once(target, ready, options),
        once(target, 'close', options).then(() => { throw new Error('SSH connection closed before it was ready') }),
      ])
      signal.throwIfAborted()
    } finally { waiting.abort() }
  }

  private async openChannel(open: (callback: ChannelCallback) => unknown, signal: AbortSignal): Promise<ClientChannel> {
    signal.throwIfAborted()
    return new Promise((resolve, reject) => {
      const aborted = (): void => { reject(signal.reason) }
      signal.addEventListener('abort', aborted, { once: true })
      try {
        open((error, channel) => {
          signal.removeEventListener('abort', aborted)
          if (error) reject(error)
          else if (signal.aborted) channel.destroy()
          else resolve(this.track(channel))
        })
      } catch (error) {
        signal.removeEventListener('abort', aborted)
        reject(error)
      }
    })
  }

  private track<T extends ClientChannel | TLSSocket>(stream: T): T {
    this.streams.add(stream)
    stream.once('close', () => { this.streams.delete(stream) })
    stream.on('error', () => { stream.destroy() })
    return stream
  }

  private closeStreams(): void {
    for (const stream of [...this.streams].reverse()) stream.destroy()
    this.streams.clear()
  }

  private fail(error: Error): void {
    if (this.closing || this.failure !== undefined) return
    this.failure = error
    this.lifetime.abort(error)
    clearInterval(this.heartbeat)
    this.rpc?.close(error)
    this.closeStreams()
    this.socket?.destroy()
  }

  private async start(endpoint: WindowsSshEndpoint, username: string): Promise<Hello> {
    const { launch, helper, helperHash, workspace } = this.config
    const helperCommand = launch.kind === 'node-script'
      ? `${quoteRemote(launch.node)} --disable-sigusr1 ${quoteRemote(helper)}`
      : `NODE_OPTIONS='--disable-sigusr1' ${quoteRemote(helper)}`
    if (!/^[0-9a-f]{64}$/u.test(helperHash)) throw new Error('Invalid configured SSH helper digest')
    const bootstrapPath = launch.kind === 'node-script' ? launch.bootstrapPath : undefined
    const bootstrapHash = launch.kind === 'node-script' ? launch.bootstrapHash : undefined
    if ((bootstrapPath === undefined) !== (bootstrapHash === undefined) ||
      (bootstrapPath !== undefined && !posix.isAbsolute(bootstrapPath)) ||
      (bootstrapHash !== undefined && !/^[0-9a-f]{64}$/u.test(bootstrapHash))) {
      throw new Error('SSH PTC bootstrap requires a remote path and its digest')
    }
    const verifyHost = hostKeyVerifier(endpoint.hostKeySha256)
    const signal = this.requestSignal()
    const privateKey = await readFile(endpoint.identityFile, { signal })
    try {
      signal.throwIfAborted()
      const socket = createConnection({ host: endpoint.address, port: endpoint.port })
      this.socket = socket
      this.disconnected = new Promise(resolve => socket.once('close', () => resolve()))
      socket.on('error', (error: Error) => this.fail(error))
      this.client.on('error', (error: Error) => this.fail(error))
      this.client.once('close', () => this.fail(new Error('SSH transport disconnected')))
      const connected = this.waitFor(this.client, 'ready', signal)
      // A synchronous config error still causes the connection wait to be cancelled on failure.
      void connected.catch(() => {})
      this.client.connect({
        sock: socket,
        username,
        privateKey,
        authHandler: ['publickey'],
        hostVerifier: verifyHost,
        readyTimeout: requestTimeoutMs,
        keepaliveInterval: 10_000,
        keepaliveCountMax: 3,
      })
      await connected
    } finally { privateKey.fill(0) }

    const control = await this.openChannel(callback => this.client.exec(helperCommand, callback), signal)
    control.stderr.resume()
    const rpc = new SshRpcPeer(control, control, 64 * 1024 * 1024, 128)
    this.rpc = rpc
    rpc.once('closed', (error: Error) => this.fail(error))
    const hello = await rpc.request('hello', {
      protocol: SSH_PROTOCOL_VERSION, workspace, leaseMs,
      ...(bootstrapPath === undefined ? {} : { bootstrapPath }),
    }, helloSchema, signal)
    if (hello.hash !== helperHash || hello.kind !== launch.kind || hello.bootstrapHash !== bootstrapHash) {
      throw new Error('SSH helper identity differs from the configured artifact')
    }
    signal.throwIfAborted()
    this.hello = hello
    let heartbeatPending: Promise<unknown> | undefined
    this.heartbeat = setInterval(() => {
      heartbeatPending ??= rpc.request('heartbeat', {}, closeResult, AbortSignal.timeout(leaseMs / 2))
        .catch((error: unknown) => this.fail(error instanceof Error ? error : new Error('SSH helper heartbeat failed')))
        .finally(() => { heartbeatPending = undefined })
    }, leaseMs / 3)
    this.heartbeat.unref()
    return hello
  }
}

/** Resolve only the deployment's configured aliases and use the caller's bound Linux identity. */
export function createWindowsSshProvider(targets: ReadonlyMap<string, WindowsSshEndpoint>): SshExecutionProviders['ssh'] {
  return async (ctx, config) => {
    const identity = /^([a-z_][a-z0-9_-]*)@([A-Za-z0-9][A-Za-z0-9_.-]*)$/u.exec(config.host)
    const endpoint = identity === null ? undefined : targets.get(identity[2])
    if (identity === null || endpoint === undefined) throw new Error('Windows SSH target is not configured')
    await new WindowsSshConnection(ctx, config, endpoint, identity[1]).ready
  }
}
