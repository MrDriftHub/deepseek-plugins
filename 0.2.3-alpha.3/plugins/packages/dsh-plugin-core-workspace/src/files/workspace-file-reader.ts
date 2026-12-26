import { posix } from 'node:path'
import { FsError } from '@deepseek-ai/dsh-fs'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-api-workspace-files'
import { providerForScope } from '../execution/execution-adapter.js'
import type { WorkspaceFileRequest } from './workspace-file-backend.js'
import { isAttachmentInputPath, isChatSessionPath, isPathInside } from '../workspace/workspace-path-policy.js'
const readerTimeoutMs = 60_000
const cleanupTimeoutMs = 2_000

export async function* readWorkspaceFile(
  request: WorkspaceFileRequest, path: string, range: { offset: number; length: number } | undefined,
  caller?: AbortSignal,
): AsyncIterable<Buffer> {
  const home = request.ordinaryRoot ? request.ordinaryRoot(path) : request.execution.home
  if (!home || !isPathInside(home, path) || path === home || (!request.ordinaryRoot && isChatSessionPath(home, path))
    || (isAttachmentInputPath(path) && request.inputs.get(path) !== path)) {
    throw new RemoteError('workspace-file/not-found', 'File is unavailable', { path })
  }
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(readerTimeoutMs), ...caller === undefined ? [] : [caller]])
  const provider = providerForScope(request.execution, 'subprocess')
  if (range && ![range.offset, range.length].every(n => Number.isSafeInteger(n) && n >= 0)) {
    throw new FsError('Invalid workspace byte range', 'FS_IO_ERROR')
  }
  request.check()
  const reader = provider.spawn({
    argv: request.execution.operations.read(home, posix.relative(home, path),
      String(range?.offset ?? 0), range === undefined ? 'all' : String(range.length)),
    cwd: '/',
    stdio: { stdin: 'ignore', stdout: 'pipe', stderr: { maxBytes: 1024 } },
    graceMs: 1000,
    signal,
  })
  void reader.done.catch(() => {})
  let finished = false
  try {
    if (reader.stdout === undefined) throw new FsError('Workspace reader has no output stream', 'FS_IO_ERROR')
    let bytes = 0
    for await (const part of reader.stdout) {
      signal.throwIfAborted()
      request.check()
      if (!Buffer.isBuffer(part)) throw new FsError('Invalid workspace reader output', 'FS_IO_ERROR')
      bytes += part.length
      if (range !== undefined && bytes > range.length) throw new FsError('Workspace reader exceeded its byte range', 'FS_IO_ERROR')
      yield part
    }
    const exit = await reader.done
    finished = true
    signal.throwIfAborted()
    if (exit.exitCode === 20) throw new RemoteError('workspace-file/not-found', 'File is unavailable', { path })
    if (exit.exitCode !== 0 || (range !== undefined && bytes !== range.length)) {
      throw new FsError('Workspace file could not be read consistently', 'FS_IO_ERROR')
    }
  } finally {
    if (!finished) reader.terminate()
    await reader.waitForExit(AbortSignal.timeout(cleanupTimeoutMs)).catch(() => {})
  }
}
