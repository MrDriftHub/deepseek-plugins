import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import { posix } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { AttachmentStore, FileAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { attachmentInputDirectory } from './workspace-path-policy.js'

const timeoutMs = 120_000
const outputLimit = 1024

type PathScope = {
  readonly paths: ReadonlyMap<string, string>
  readonly authorized: () => boolean
}
const paths = new AsyncLocalStorage<PathScope>()

export function withExecutionAttachmentPaths<T>(
  mapping: ReadonlyMap<string, string>, authorized: () => boolean, operation: () => T,
): T {
  return paths.run({ paths: mapping, authorized }, operation)
}

export function executionAttachmentPath(hostPath: string): string | undefined {
  const current = paths.getStore()
  return current?.authorized() ? current.paths.get(hostPath) : undefined
}

// Run as the authenticated Debian account. Directory handles keep subsequent
// operations anchored even if a path is renamed while the receiver is active.
const receiveAttachment = `
const { createHash, randomUUID } = require('node:crypto')
const { constants, promises: fs } = require('node:fs')
const { pipeline } = require('node:stream/promises')
const { Transform } = require('node:stream')
const { join } = require('node:path')
const [workspace, session, leaf, expectedDigest, expectedSize] = process.argv.slice(1)
const handles = []
const cancelled = new AbortController()
process.once('SIGTERM', () => cancelled.abort())
process.once('SIGINT', () => cancelled.abort())
const at = (handle, name) => join('/proc/self/fd', String(handle.fd), name)
const directory = async (path, create) => {
  if (create) {
    try { await fs.mkdir(path, { mode: 0o700 }) }
    catch (error) { if (error.code !== 'EEXIST') throw error }
  }
  const handle = await fs.open(path, constants.O_DIRECTORY | constants.O_NOFOLLOW)
  handles.push(handle)
  return handle
}
async function main() {
  if (!/^[a-f0-9]{64}$/.test(session) || !/^[a-f0-9]{64}(?:\\.[a-z0-9]{1,12})?$/.test(leaf)
    || !/^[a-f0-9]{64}$/.test(expectedDigest) || !/^\\d+$/.test(expectedSize)) throw Error('Invalid attachment metadata')
  const root = await directory(workspace, false)
  if (await fs.readlink('/proc/self/fd/' + root.fd) !== workspace) throw Error('Workspace changed')
  const metadata = await directory(at(root, '.dsh'), true)
  const inputs = await directory(at(metadata, 'attachment-inputs'), true)
  const selected = await directory(at(inputs, session), true)
  const privateDirectory = await selected.stat()
  if (privateDirectory.uid !== process.getuid() || (privateDirectory.mode & 0o077) !== 0) throw Error('Attachment directory is not private')
  const target = at(selected, leaf)
  const temporary = at(selected, '.receiving-' + randomUUID())
  const digest = createHash('sha256')
  let bytes = 0
  let file
  try {
    file = await fs.open(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600)
    const checked = new Transform({ transform(chunk, _encoding, done) {
      bytes += chunk.length
      if (bytes > Number(expectedSize)) return done(Error('Attachment is larger than expected'))
      digest.update(chunk)
      done(null, chunk)
    } })
    await pipeline(process.stdin, checked, file.createWriteStream(), { signal: cancelled.signal })
    cancelled.signal.throwIfAborted()
    if (bytes !== Number(expectedSize) || digest.digest('hex') !== expectedDigest) throw Error('Attachment integrity check failed')
    if (await fs.readlink('/proc/self/fd/' + selected.fd) !== join(workspace, '.dsh', 'attachment-inputs', session)) throw Error('Attachment directory changed')
    await fs.chmod(temporary, 0o400)
    await fs.rename(temporary, target)
  } finally {
    await file?.close().catch(() => {})
    await fs.unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error })
  }
}
main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
}).finally(() => Promise.allSettled(handles.map(handle => handle.close())))
`

export async function stageExecutionAttachment(options: {
  attachments: AttachmentStore
  subprocess: SubprocessRuntime
  sessionId: string
  workspace: string
  ref: FileAttachmentRef
  signal: AbortSignal
}): Promise<string> {
  const { attachments, subprocess, sessionId, workspace, ref } = options
  const digest = /^sha256:([a-f0-9]{64})$/u.exec(ref.attachmentId)?.[1]
  if (digest === undefined || !Number.isSafeInteger(ref.bytes) || ref.bytes < 0
    || !workspace.startsWith('/') || posix.normalize(workspace) !== workspace || /[\x00-\x1f\\]/u.test(workspace)) {
    throw new Error('Invalid attachment execution target')
  }
  const signal = AbortSignal.any([options.signal, AbortSignal.timeout(timeoutMs)])
  const session = createHash('sha256').update(sessionId).digest('hex')
  const extension = /\.[a-z0-9]{1,12}$/u.exec(ref.name.toLowerCase())?.[0] ?? ''
  const leaf = digest + extension
  const node = await subprocess.resolveExecutable('node', undefined, signal)
  const receiver = await subprocess.spawn({
    argv: [node, '-e', receiveAttachment, '--', workspace, session, leaf, digest, String(ref.bytes)],
    cwd: workspace,
    stdio: { stdin: 'pipe', stdout: { maxBytes: outputLimit }, stderr: { maxBytes: outputLimit } },
    graceMs: 1_000,
    signal,
  })
  try {
    if (receiver.stdin === undefined) throw new Error('The SSH attachment receiver has no input')
    const transfer = pipeline(Readable.from(attachments.readFileStream(ref, signal)), receiver.stdin, { signal })
    const [, exit] = await Promise.all([transfer, receiver.done])
    signal.throwIfAborted()
    if (exit.exitCode !== 0) throw new Error('The SSH attachment receiver did not publish the file')
    return posix.join(workspace, attachmentInputDirectory, session, leaf)
  } catch (error) {
    receiver.terminate()
    await receiver.done.catch(() => {})
    throw error
  }
}
