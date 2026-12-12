import { posix } from 'node:path'
import { FsError } from '@deepseek-ai/dsh-fs'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-api-workspace-files'
import { providerForScope } from './execution-adapter.js'
import type { WorkspaceFileRequest } from './workspace-file-backend.js'
import { attachmentInputDirectory, isAttachmentInputPath, isPathInside } from './workspace-path-policy.js'

// Start at the kernel root, open every segment without following links and use
// the resulting file descriptor for the entire read.
const readFile = `
const { constants, promises: fs } = require('node:fs')
const [home, path, position, amount] = process.argv.slice(1)
const [privateParent, privateLeaf] = ${JSON.stringify(attachmentInputDirectory.split('/'))}
const flags = constants.O_RDONLY | constants.O_NOFOLLOW
const descriptor = handle => '/proc/self/fd/' + handle.fd
const at = (handle, name) => descriptor(handle) + '/' + name
const segments = path => {
  const parts = path.split('/')
  if (parts.some(part => !part || part === '.' || part === '..' || part.includes('\\0'))) {
    throw Object.assign(Error('Invalid path'), { code: 'ENOENT' })
  }
  return parts
}
const close = handle => handle?.close().catch(() => {})
async function through(base, names) {
  let current = base
  try {
    for (const name of names) {
      const next = await fs.open(at(current, name), flags | constants.O_DIRECTORY)
      if (current !== base) await close(current)
      current = next
    }
    return current
  } catch (error) {
    if (current !== base) await close(current)
    throw error
  }
}
async function main() {
  const rootParts = home.startsWith('/') ? segments(home.slice(1)) : []
  const fileParts = segments(path)
  const all = rootParts.concat(fileParts)
  const offset = Number(position)
  const length = amount === 'all' ? undefined : Number(amount)
  if (!rootParts.length || all.some((part, index) => part === privateParent && all[index + 1] === privateLeaf)
      || !/^\\d+$/.test(position) || !Number.isSafeInteger(offset)
      || (length !== undefined && (!/^\\d+$/.test(amount) || !Number.isSafeInteger(length)))) {
    throw Object.assign(Error('Invalid file request'), { code: 'ENOENT' })
  }
  const absolute = home + '/' + path
  let filesystem, root, directory, file
  try {
    filesystem = await fs.open('/', flags | constants.O_DIRECTORY)
    root = await through(filesystem, rootParts)
    directory = await through(root, fileParts.slice(0, -1))
    file = await fs.open(at(directory, fileParts.at(-1)), flags | constants.O_NONBLOCK)
    const verify = async () => {
      if (await fs.readlink(descriptor(root)) !== home || await fs.readlink(descriptor(file)) !== absolute) {
        throw Object.assign(Error('Account home or file moved'), { code: 'ENOENT' })
      }
    }
    await verify()
    const before = await file.stat({ bigint: true })
    if (!before.isFile() || before.size > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw Object.assign(Error('File is unavailable'), { code: 'ENOENT' })
    }
    const size = Number(before.size)
    const end = length === undefined ? size : offset + Math.min(length, Math.max(0, size - offset))
    const buffer = Buffer.allocUnsafe(64 * 1024)
    for (let cursor = offset; cursor < end;) {
      const { bytesRead } = await file.read(buffer, 0, Math.min(buffer.length, end - cursor), cursor)
      if (bytesRead === 0) throw Error('Workspace file changed')
      await new Promise((resolve, reject) => {
        process.stdout.write(buffer.subarray(0, bytesRead), error => error ? reject(error) : resolve())
      })
      cursor += bytesRead
    }
    const after = await file.stat({ bigint: true })
    if (before.size !== after.size || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs) {
      throw Error('Workspace file changed')
    }
    await verify()
  } finally {
    await close(file)
    if (directory !== root) await close(directory)
    await close(root)
    await close(filesystem)
  }
}
main().catch(error => {
  process.exitCode = ['ENOENT', 'ELOOP', 'ENOTDIR', 'EACCES', 'EPERM'].includes(error.code) ? 20 : 21
})
`

const readerTimeoutMs = 60_000
const cleanupTimeoutMs = 2_000

export async function* readWorkspaceFile(
  request: WorkspaceFileRequest, path: string, range: { offset: number; length: number } | undefined,
  caller?: AbortSignal,
): AsyncIterable<Buffer> {
  const home = request.ordinaryRoot ? request.ordinaryRoot(path) : request.execution.home
  if (!home || !isPathInside(home, path) || path === home || isAttachmentInputPath(path)) {
    throw new RemoteError('workspace-file/not-found', 'File is unavailable', { path })
  }
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(readerTimeoutMs), ...caller === undefined ? [] : [caller]])
  const provider = providerForScope(request.execution, 'subprocess')
  const node = await provider.resolveExecutable('node', undefined, signal)
  if (!posix.isAbsolute(node)) throw new FsError('Workspace reader executable is unavailable', 'FS_IO_ERROR')
  request.check()
  const reader = provider.spawn({
    argv: [node, '-e', readFile, '--', home, posix.relative(home, path),
      String(range?.offset ?? 0), range === undefined ? 'all' : String(range.length)],
    cwd: '/',
    env: { NODE_OPTIONS: undefined, NODE_PATH: undefined },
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
