import { mkdtempSync } from 'node:fs'
import { rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SubprocessOutputMode } from '@deepseek-ai/dsh-subprocess'
import { OutputCollector } from '@deepseek-ai/dsh-subprocess-local/output'
import type { NativeConnection } from './connection.js'

// A bounded local collector can spool while all execution channels are busy.
// Publish only a complete spill under the SSH login, never a Web-local path.
export function collector(name: string, mode: SubprocessOutputMode, ssh: NativeConnection,
  signal: AbortSignal, warn: (error: unknown) => void) {
  if (typeof mode !== 'object') return
  const dir = mode.spill && mode.spill.maxBytes > mode.maxBytes ? mkdtempSync(join(tmpdir(), 'ssh-output-')) : undefined
  const tail = new OutputCollector(mode.maxBytes, name, dir && mode.spill
    ? { maxBytes: mode.spill.maxBytes, dir, onFailure: warn } : undefined)
  let remote: string | undefined
  return {
    push(chunk: Buffer) { tail.push(chunk) },
    readFrom(offset: number) {
      const { text, nextOffset, lossy } = tail.readFrom(offset)
      return { text, nextOffset, lossy, ...(remote ? { spillPath: remote } : {}) }
    },
    async seal() {
      try {
        tail.seal()
        const path = tail.readFrom(0).spillPath
        if (dir && path && !signal.aborted) {
          const { size } = await stat(path)
          remote = await ssh.storeOutput(path, size, signal)
        }
      } catch (error) {
        if (!signal.aborted) warn(error)
      } finally {
        if (dir) await rm(dir, { recursive: true, force: true })
      }
    },
  }
}
