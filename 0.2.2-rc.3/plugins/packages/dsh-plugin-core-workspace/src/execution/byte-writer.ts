import { FsError, type FileSystem, type FsTarget, type FsVersion, type FsWriteIntent } from '@deepseek-ai/dsh-fs'
import type { SandboxExecutionPolicy } from '@deepseek-ai/dsh-sandbox'

// RC's FileSystem has no binary write method. Only our account adapters expose it.
interface ByteWriter {
  writeBytes(target: FsTarget, bytes: Uint8Array, expected: FsWriteIntent, signal: AbortSignal,
    policy: SandboxExecutionPolicy): Promise<{ version: FsVersion }>
}

export function requireByteWriter(fs: FileSystem): asserts fs is FileSystem & ByteWriter {
  if (!('writeBytes' in fs) || typeof fs.writeBytes !== 'function') {
    throw new FsError('Account filesystem cannot publish binary data', 'FS_IO_ERROR')
  }
}

export type ByteWrite = Parameters<ByteWriter['writeBytes']>
