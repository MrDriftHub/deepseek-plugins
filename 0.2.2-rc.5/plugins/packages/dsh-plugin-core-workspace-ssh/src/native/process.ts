import { once } from 'node:events'
import { PassThrough } from 'node:stream'
import type { ClientChannel } from 'ssh2'
import { SubprocessRuntime, SubprocessExecutableNotFoundError, type SubprocessHandle, type SubprocessSpawnSpec,
  type SubprocessOutcome, type SubprocessTerminalSpawnSpec, type SubprocessTerminalHandle } from '@deepseek-ai/dsh-subprocess'
import { collector } from './output.js'
import { CommandFailure, connection } from './connection.js'
import { terminalObserver } from './terminal.js'
import { withEnvironment } from './sandbox.js'

function completion(channel: ClientChannel, signal: AbortSignal, grace: number) {
  const stop = () => {
    if (channel.destroyed) return
    channel.signal('TERM')
    timer = setTimeout(() => {
      if (!channel.destroyed) { channel.signal('KILL'); channel.close() }
    }, Math.max(100, grace)).unref()
  }
  let timer: NodeJS.Timeout | undefined
  signal.addEventListener('abort', stop, { once: true })
  if (signal.aborted) stop()
  return once(channel, 'close').then(([code, name]): SubprocessOutcome => {
    if (typeof code !== 'number' && !name && !signal.aborted) throw new Error('SSH channel closed without an exit status')
    const exitSignal = name ? String(name).replace(/^(?:SIG)?/, 'SIG') as NodeJS.Signals : null
    return { exitCode: code ?? null, signal: exitSignal ?? (signal.aborted ? 'SIGTERM' : null) }
  }).finally(() => { clearTimeout(timer); signal.removeEventListener('abort', stop) })
}

export class NativeProcesses extends SubprocessRuntime {
  static inject = ['ssh', 'sandboxPolicy']
  private readonly ssh = connection(this.ctx)

  async resolveExecutable(command: string, env?: Record<string, string>, signal?: AbortSignal) {
    try {
      const result = await this.ssh.capture(withEnvironment(['/bin/sh', '-c',
        'p=$(command -v -- "$1") && [ -x "$p" ] && realpath -e -- "$p"', 'lookup', command], env), signal)
      return result.toString().trimEnd()
    } catch (error) {
      if (error instanceof CommandFailure) throw new SubprocessExecutableNotFoundError(command, { cause: error })
      throw error
    }
  }

  async terminalEnvironment(signal?: AbortSignal) {
    signal?.throwIfAborted()
    return { platform: 'posix' as const, defaultShell: '/bin/bash' }
  }

  spawn(spec: SubprocessSpawnSpec): SubprocessHandle {
    const ssh = this.ssh
    const { stdio } = spec
    if (stdio.control) throw new Error('Control pipes require the isolated Web worker')
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, ssh.connectionSignal, ...spec.signal ? [spec.signal] : []])
    const stdin = stdio.stdin === 'pipe' ? new PassThrough() : undefined
    const stdout = stdio.stdout === 'pipe' ? new PassThrough() : undefined
    const stderr = stdio.stderr === 'pipe' ? new PassThrough() : undefined
    const collect = (name: 'stdout' | 'stderr') => collector(name, stdio[name], ssh, signal,
      error => this.ctx.logger.warn('Could not retain complete SSH output', error))
    const collected = { stdout: collect('stdout'), stderr: collect('stderr') }
    const run = async (): Promise<SubprocessOutcome> => {
      // The SSH channel owns timeout's process group, even on a lost transport.
      // ssh2 stops forwarding signal requests after channel EOF. Give the
      // command its own EOF while keeping the SSH request channel alive.
      const command = withEnvironment(spec.argv, spec.env)
      const input = typeof stdio.stdin === 'object' ? Buffer.from(stdio.stdin.data) : undefined
      const child = stdin ? command : input?.length
        ? ['/bin/sh', '-c', 'n=$1; shift; /usr/bin/head -c "$n" | "$@"', 'stdin', String(input.length), ...command]
        : ['/bin/sh', '-c', 'exec "$@" </dev/null', 'stdin', ...command]
      const argv = ['/usr/bin/setpriv', '--nnp', '--pdeathsig', 'TERM', '--', '/usr/bin/timeout',
        '-k', Math.max(0.1, spec.graceMs / 1000) + 's', '0', ...child]
      const channel = await ssh.open(argv, spec.cwd, signal)
      const exit = completion(channel, signal, spec.graceMs)
      for (const name of ['stdout', 'stderr'] as const) {
        const stream = name === 'stdout' ? channel : channel.stderr
        const pipe = name === 'stdout' ? stdout : stderr
        if (pipe) stream.pipe(pipe)
        else if (stdio[name] === 'inherit') stream.pipe(process[name], { end: false })
        else stream.on('data', (bytes: Buffer) => collected[name]!.push(bytes))
      }
      if (stdin) stdin.pipe(channel)
      else if (input?.length) channel.write(input)
      return exit
    }
    const done = run().catch(error => {
      if (signal.aborted && !ssh.connectionSignal.aborted) return { exitCode: null, signal: 'SIGTERM' as const }
      throw error
    }).finally(async () => {
      stdin?.destroy()
      stdout?.end()
      stderr?.end()
      await Promise.all([collected.stdout?.seal(), collected.stderr?.seal()])
    })
    return {
      stdin, stdout, stderr, control: undefined, collected, done,
      terminate: () => controller.abort(),
      async waitForExit(bound) {
        if (!bound) { await done; return true }
        if (bound.aborted) return false
        let cancel!: () => void
        const interrupted = new Promise<false>(resolve => {
          cancel = () => resolve(false)
          bound.addEventListener('abort', cancel, { once: true })
        })
        try { return await Promise.race([done.then(() => true), interrupted]) }
        finally { bound.removeEventListener('abort', cancel) }
      },
    }
  }

  async spawnTerminal(spec: SubprocessTerminalSpawnSpec): Promise<SubprocessTerminalHandle> {
    const ssh = this.ssh
    const stop = new AbortController()
    const signal = AbortSignal.any([stop.signal, ssh.connectionSignal, ...spec.signal ? [spec.signal] : []])
    // The terminal controller prepares the agent's session fence or the
    // authenticated user's shell. Never wrap it again with the Web cwd.
    const argv = withEnvironment(spec.argv, spec.env)
    const channel = await ssh.open(argv, spec.cwd, signal, { cols: spec.cols, rows: spec.rows, term: spec.terminalType })
    const output = new PassThrough()
    const done = completion(channel, signal, spec.graceMs)
    const pid = await new Promise<number>((resolve, reject) => {
      let header = ''
      channel.on('data', (bytes: Buffer) => {
        if (header === 'ready') { if (!output.write(bytes)) channel.pause(); return }
        const split = bytes.indexOf(10)
        header += bytes.subarray(0, split === -1 ? bytes.length : split).toString()
        if (split === -1 && header.length < 20) return
        if (!/^[1-9]\d*\r?$/.test(header)) { stop.abort(); reject(new Error('Invalid SSH terminal pid')); return }
        resolve(Number(header))
        header = 'ready'
        output.write(bytes.subarray(split + 1))
      })
      output.on('drain', () => channel.resume())
      done.then(() => { output.end(); reject(new Error('SSH terminal ended before startup')) }, reject)
    })
    const observer = terminalObserver(ssh, pid, signal)
    return {
      pid, output, done,
      async write(data) { observer.input(); if (!channel.write(data)) await once(channel, 'drain', { signal }) },
      async resize(cols, rows) { channel.setWindow(rows, cols, 0, 0) },
      inspectForeground: observer.inspectForeground,
      inspectActivity: observer.inspectActivity,
      signalForeground: observer.signalForeground,
      async terminate() { stop.abort(); await done },
    }
  }
}
