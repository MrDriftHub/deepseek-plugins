import { posix } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { AttachmentError, isAttachmentError, type FileAttachmentRef, type ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { SessionId } from '@deepseek-ai/dsh-session'
import { centralSessionDirectoryKey, type CentralSessionDirectory } from '../session/central-session-state.js'
import { ordinaryService } from '../session/ordinary-session.js'
import { isAttachmentInputPath, isPathInside } from '../workspace/workspace-path-policy.js'
import type { AttachmentScope, AttachmentScopeService } from './attachment-scope.js'
import { attachmentDirectory } from './attachment-path.js'
import { captureUploadFailure } from './upload-audit.js'

interface FileEntry { readonly path: string; readonly digest: string; readonly bytes: number }
interface SessionFiles {
  verifyMany(entries: readonly FileEntry[], signal: AbortSignal): Promise<('ok' | 'missing' | 'corrupt')[]>
  read(path: string, digest: string, bytes: number, signal?: AbortSignal): AsyncIterable<Uint8Array>
  write(path: string, data: AsyncIterable<Uint8Array>, digest: string, bytes: number, signal?: AbortSignal): Promise<void>
}

interface AccountAccess {
  readonly home: string
  readonly sessionFiles: SessionFiles
  readonly signal: AbortSignal
}

export interface SessionReadAccess {
  readonly home: string
  readonly signal: AbortSignal
  readonly sessionFiles: Pick<SessionFiles, 'read' | 'verifyMany'>
}

interface SessionReader {
  active(): boolean
  use<T>(signal: AbortSignal, task: (access: SessionReadAccess) => Promise<T>): Promise<T>
}

// Private to the workspace plugin. Neither the SSH scope nor a path-based
// read API is exposed on the public attachment or user-execution services.
type Acquire = (grant: AttachmentScope) => SessionReader
const agents = new WeakMap<Agent, Acquire>()
const readers = new WeakMap<AttachmentScope, SessionReader>()

export function registerSessionReader(agent: Agent, acquire: Acquire) {
  if (agents.has(agent)) unavailable()
  agents.set(agent, acquire)
  return () => { agents.delete(agent) }
}

export function bindSessionReader(grant: AttachmentScope, agent: Agent) {
  const reader = agents.get(agent)?.(grant)
  if (!reader?.active() || readers.has(grant)) unavailable()
  readers.set(grant, reader)
}

export function sessionReaderActive(grant: AttachmentScope): boolean {
  const reader = readers.get(grant)
  return !reader || reader.active()
}

interface AccountFiles {
  withFiles<T>(accountId: string, signal: AbortSignal, task: (access: AccountAccess) => Promise<T>): Promise<T>
}

type Ref = FileAttachmentRef | ImageAttachmentRef
interface Access {
  readonly path: string
  data(): AsyncIterable<Uint8Array>
  write(source: AsyncIterable<Uint8Array>): Promise<void>
}
interface Batch {
  file(ref: Ref): Access
  verify(refs: readonly Ref[]): ReturnType<SessionFiles['verifyMany']>
}
function unavailable(): never {
  throw new AttachmentError('The attachment session is unavailable.', 'ATTACHMENT_READ_FAILED')
}

function fileKey(ref: Ref) {
  const digest = /^sha256:([0-9a-f]{64})$/u.exec(ref.attachmentId)?.[1]
  if (!digest || !Number.isSafeInteger(ref.bytes) || ref.bytes < 0) {
    throw new AttachmentError('Invalid attachment reference.', 'INVALID_ATTACHMENT_REF')
  }
  const image = 'mediaType' in ref
  const extension = image ? ({ 'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif', 'image/webp': '.webp' })[ref.mediaType]
    : /\.[a-z0-9]{1,12}$/u.exec(ref.name.toLowerCase())?.[0] ?? ''
  if (typeof extension !== 'string') throw new AttachmentError('Invalid image reference.', 'INVALID_ATTACHMENT_REF')
  return { digest, leaf: (image ? 'images/' : 'files/') + digest + extension }
}

export class SessionFilesAccess {
  constructor(private readonly ctx: Context) {}

  current(): AttachmentScope {
    const authority = this.ctx.get('platform.attachmentScope') as AttachmentScopeService | undefined
    const scope = authority?.current()
    if (!scope || scope.signal.aborted) unavailable()
    return scope
  }

  use<T>(ref: Ref, signal: AbortSignal | undefined, writing: boolean, operation: (file: Access) => Promise<T>) {
    return this.batch(signal, writing, batch => operation(batch.file(ref)))
  }

  /** The transport lives only for this callback, under a single immutable session header. */
  async batch<T>(signal: AbortSignal | undefined, writing: boolean, operation: (batch: Batch) => Promise<T>): Promise<T> {
    const scope = this.current()
    const { accountId, sessionId } = scope
    const bound = signal ? AbortSignal.any([signal, scope.signal]) : scope.signal
    const directory = this.ctx.get(centralSessionDirectoryKey) as CentralSessionDirectory | undefined
    const owner = directory?.record(accountId, sessionId)
    const reader = readers.get(scope)
    const service = this.ctx.get('platform.accountFiles') as AccountFiles | undefined
    if (!owner || !service || (reader && writing) || isAttachmentInputPath(owner.cwd)) unavailable()
    let stage = 'sessionPersistence.stat'
    try {
      bound.throwIfAborted()
      const { header } = await this.ctx.sessionPersistence.stat(SessionId(sessionId), { signal: bound }) ?? {}
      if (!header || header.id !== sessionId || header.origin !== undefined || header.cwd !== owner.cwd
        || !Number.isSafeInteger(header.createdAt) || header.createdAt < 0 || this.current() !== scope) unavailable()
      const ordinary = owner.kind === 'ordinary'
      if (ordinary && !ordinaryService(this.ctx)?.accepts(accountId, sessionId, owner.cwd)) unavailable()
      // The header pins a private chat directory even after the daily working directory rotates.
      const root = ordinary ? owner.cwd : attachmentDirectory(owner.cwd, sessionId, header.createdAt)
      const check = () => {
        bound.throwIfAborted()
        const current = directory?.record(accountId, sessionId)
        if (this.current() !== scope || !current || current.cwd !== header.cwd || current.kind !== owner.kind
          || (ordinary && !ordinaryService(this.ctx)?.accepts(accountId, sessionId, current.cwd))) unavailable()
      }
      const entry = (ref: Ref) => {
        check()
        const { digest, leaf } = fileKey(ref)
        return { path: posix.join(root, ordinary ? posix.basename(leaf) : leaf), digest, bytes: ref.bytes }
      }
      stage = 'platform.accountFiles.withFiles'
      const run = async ({ home, sessionFiles, signal }: AccountAccess | SessionReadAccess) => {
        if (!posix.isAbsolute(owner.cwd) || posix.normalize(owner.cwd) !== owner.cwd || !isPathInside(home, owner.cwd)
          || !sessionFiles) unavailable()
        check()
        return operation({
          verify: refs => sessionFiles.verifyMany(refs.map(entry), signal),
          file(ref) {
            const { path, digest, bytes } = entry(ref)
            return {
              path,
              data: () => sessionFiles.read(path, digest, bytes, signal),
              write: source => {
                if (!writing || !('write' in sessionFiles)) unavailable()
                stage = 'sessionFiles.write'
                return sessionFiles.write(path, source, digest, bytes, signal)
              },
            }
          },
        })
      }
      const result = reader ? await reader.use(bound, run) : await service.withFiles(accountId, bound, run)
      check()
      return result
    } catch (error) {
      bound.throwIfAborted()
      if (writing) captureUploadFailure(scope, stage, error)
      if (isAttachmentError(error)) throw error
      const code = (error as { code?: string })?.code
      if (!writing && code === 'SESSION_FILE_MISSING') throw new AttachmentError('Attachment not found.', 'ATTACHMENT_NOT_FOUND')
      if (code === 'SESSION_FILE_CORRUPT') throw new AttachmentError('Attachment integrity check failed.', 'ATTACHMENT_CORRUPT')
      throw new AttachmentError('Workspace attachment unavailable.', writing ? 'ATTACHMENT_WRITE_FAILED' : 'ATTACHMENT_READ_FAILED', { cause: error })
    }
  }
}
