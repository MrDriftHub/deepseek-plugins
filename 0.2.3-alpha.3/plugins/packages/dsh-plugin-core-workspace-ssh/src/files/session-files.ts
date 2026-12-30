import { createHash } from 'node:crypto'
import { pipeline } from 'node:stream/promises'
import { FsError } from '@deepseek-ai/dsh-fs'
import type { SubprocessHandle } from '@deepseek-ai/dsh-subprocess'
import { python } from '../commands/file-commands.js'
import { sessionCommand, verificationBatchLimit, verificationInputLimit, verificationOutputLimit } from '../commands/session-command.js'
import { fileOperation } from '../commands/operations.js'
import { providerForScope, type SshExecutionScope } from '../scope.js'
import { EnvironmentError } from '../types.js'

const instant = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/u
const hash = /^[a-f0-9]{64}$/u
const leaf = /^([a-f0-9]{64})(?:\.[a-z0-9]{1,12})?$/u
const chatId = /^session-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u
const chunkSize = 128 * 1024
interface SessionEntry { path: string; digest: string; bytes: number }
type Integrity = 'ok' | 'missing' | 'corrupt'

function denied(): never {
  throw new FsError('Invalid or inaccessible session file', 'FS_PERMISSION_DENIED')
}
function corrupt() {
  return new EnvironmentError('SESSION_FILE_CORRUPT', 'Session file failed its integrity check')
}
function failed() {
  return new EnvironmentError('SESSION_FILE_TRANSFER', 'Could not transfer the session file over SSH')
}

export function assertChatDirectory(home: string, path: string): void {
  if (typeof path !== 'string' || !path.startsWith(home + '/.tmp/')) denied()
  const parts = path.slice(home.length + 1).split('/')
  if (parts.length !== 3 || !chatId.test(parts[2]) || !/^\d{4}-\d{2}-\d{2}$/u.test(parts[1])) denied()
  const day = new Date(parts[1] + 'T00:00:00.000Z')
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== parts[1]) denied()
}

function validate(home: string, path: string, digest: string, bytes: number) {
  const parts = path.slice(home.length + 1).split('/')
  if (!path.startsWith(home + '/') || typeof digest !== 'string' || !hash.test(digest)
    || leaf.exec(parts.at(-1)!)?.[1] !== digest || !Number.isSafeInteger(bytes) || bytes < 0) denied()
  if (parts[0] === '.tmp' && (parts.length === 4 || chatId.test(parts[2]))) {
    assertChatDirectory(home, path.slice(0, path.lastIndexOf('/')))
    return
  }
  const [marker, time, session, kind] = parts.slice(-5)
  if (marker !== '.session' || parts.indexOf(marker) !== parts.length - 5 || !instant.test(time)
    || !hash.test(session) || (kind !== 'files' && kind !== 'images')) denied()
  // Check calendar validity without translating the directory to local time.
  const iso = time.replace(' ', 'T') + '.000Z'
  const parsed = new Date(iso)
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString() !== iso) denied()
}

async function* payload(data: AsyncIterable<Uint8Array>, bytes: number, signal: AbortSignal) {
  let count = 0
  for await (const chunk of data) {
    signal.throwIfAborted()
    if (!(chunk instanceof Uint8Array) || chunk.byteLength > bytes - count) throw corrupt()
    count += chunk.byteLength
    for (let offset = 0; offset < chunk.byteLength; offset += chunkSize) {
      yield chunk.subarray(offset, offset + chunkSize)
    }
  }
  signal.throwIfAborted()
  if (count !== bytes) throw corrupt()
  // EOF alone could also mean a broken source or a cancelled SSH connection.
  yield Buffer.from('!')
}

export function createSessionFiles(scope: SshExecutionScope, active: AbortSignal,
  confined: (root: string, path: string) => string, login?: string) {
  function start(op: 'read' | 'write' | 'verify', path: string, digest: string, bytes: number, requested?: AbortSignal) {
    validate(scope.home, confined(scope.home, path), digest, bytes)
    return launch(op, [path, digest, String(bytes)], requested)
  }
  function launch(op: 'read' | 'write' | 'verify' | 'verifyMany', args: string[], requested?: AbortSignal, input?: string) {
    const caller = requested ? AbortSignal.any([active, requested]) : active
    const signal = AbortSignal.any([caller, AbortSignal.timeout(120_000)])
    function check() {
      if (scope.connectionSignal?.aborted && caller.reason === scope.connectionSignal.reason) throw failed()
      caller.throwIfAborted()
      if (signal.aborted) throw failed()
    }
    check()
    let child: SubprocessHandle
    try {
      child = providerForScope(scope, 'subprocess').spawn({
        argv: fileOperation([...python, sessionCommand, ...login ? ['borrow', login] : [], op, scope.home, ...args], scope.home),
        cwd: '/', signal, graceMs: 1_000,
        stdio: {
          stdin: op === 'write' ? 'pipe' : input === undefined ? 'ignore' : { data: input },
          stdout: op === 'read' ? 'pipe' : { maxBytes: op === 'verifyMany' ? verificationOutputLimit : 1024 },
          stderr: { maxBytes: 1024 },
        },
      })
    } catch { throw failed() }
    const done = child.done.then(result => result.exitCode, () => null)
    async function finish() {
      const code = await done
      check()
      if (code === 70) throw new EnvironmentError('SESSION_FILE_MISSING', 'Session file was not found')
      if (code === 72) denied()
      if (code === 77) throw corrupt()
      if (code !== 0) throw failed()
    }
    return { child, done, check, finish, signal }
  }

  return Object.freeze({
    async verify(path: string, digest: string, bytes: number, signal?: AbortSignal) {
      await start('verify', path, digest, bytes, signal).finish()
    },
    async verifyMany(entries: readonly SessionEntry[], signal?: AbortSignal): Promise<Integrity[]> {
      if (!Array.isArray(entries)) denied()
      const count = entries.length
      if (!Number.isSafeInteger(count) || count < 0 || count > verificationBatchLimit) denied()
      if (!count) {
        active.throwIfAborted()
        signal?.throwIfAborted()
        return []
      }
      // Snapshot only validated primitives. Never serialize a caller's object or toJSON hook.
      const rows: [string, string, number][] = []
      for (let i = 0; i < count; i++) {
        const entry = entries[i]
        if (!entry) denied()
        const { path, digest, bytes } = entry
        if (typeof path !== 'string' || path.length >= 4096 || Buffer.byteLength(path) >= 4096 || /\p{Cs}/u.test(path)) denied()
        validate(scope.home, confined(scope.home, path), digest, bytes)
        rows.push([path, digest, bytes])
      }
      const input = JSON.stringify(rows)
      if (Buffer.byteLength(input) > verificationInputLimit) denied()
      const request = launch('verifyMany', [], signal, input)
      await request.finish()
      const output = request.child.collected.stdout?.readFrom(0)
      if (!output || output.lossy || Buffer.byteLength(output.text) > verificationOutputLimit) throw failed()
      let results: unknown
      try { results = JSON.parse(output.text) } catch { throw failed() }
      if (!Array.isArray(results) || results.length !== rows.length ||
        !results.every(value => value === 'ok' || value === 'missing' || value === 'corrupt')) throw failed()
      return results
    },
    async write(path: string, data: AsyncIterable<Uint8Array>, digest: string, bytes: number, signal?: AbortSignal) {
      const request = start('write', path, digest, bytes, signal)
      try {
        if (!request.child.stdin) throw failed()
        // A blocked source iterator may not settle on abort. Observe the SSH
        // process concurrently so failure releases the caller and its scope.
        await Promise.all([
          request.finish(),
          pipeline(payload(data, bytes, request.signal), request.child.stdin, { signal: request.signal }),
        ])
      } catch (error) {
        request.child.terminate()
        await request.done
        request.check()
        if (error instanceof EnvironmentError || error instanceof FsError) throw error
        await request.finish()
        throw failed()
      }
    },
    async *read(path: string, digest: string, bytes: number, signal?: AbortSignal): AsyncGenerator<Uint8Array> {
      const { child, done, check, finish } = start('read', path, digest, bytes, signal)
      const sha = createHash('sha256')
      let count = 0
      let complete = false
      try {
        if (!child.stdout) throw failed()
        for await (const chunk of child.stdout.iterator({ destroyOnReturn: false })) {
          check()
          if (!(chunk instanceof Uint8Array) || chunk.byteLength > bytes - count) throw failed()
          count += chunk.byteLength
          sha.update(chunk)
          yield chunk
        }
        await finish()
        complete = true
        if (count !== bytes || sha.digest('hex') !== digest) throw failed()
      } catch (error) {
        check()
        if (error instanceof EnvironmentError || error instanceof FsError) throw error
        throw failed()
      } finally {
        if (!complete) {
          // A paused SSH channel cannot close until its unread data drains.
          child.terminate()
          child.stdout?.resume()
          await done
        }
      }
    },
  })
}
