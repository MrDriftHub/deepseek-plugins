import { posix } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { AttachmentError, isAttachmentError, type FileAttachmentRef, type ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { SessionId } from '@deepseek-ai/dsh-session'
import { centralSessionDirectoryKey, type CentralSessionDirectory } from '../session/central-session-state.js'
import { ordinaryService } from '../session/ordinary-session.js'
import { isAttachmentInputPath, isPathInside } from '../workspace/workspace-path-policy.js'
import type { AttachmentScope, AttachmentScopeService } from './attachment-scope.js'
import { attachmentDirectory } from './attachment-path.js'
import { captureUploadFailure } from './upload-audit.js'

interface SessionFiles {
  read(path: string, digest: string, bytes: number, signal?: AbortSignal): AsyncIterable<Uint8Array>
  write(path: string, data: AsyncIterable<Uint8Array>, digest: string, bytes: number, signal?: AbortSignal): Promise<void>
}

interface AccountAccess {
  readonly home: string
  readonly sessionFiles: SessionFiles
  readonly signal: AbortSignal
}

interface AccountFiles {
  withFiles<T>(accountId: string, signal: AbortSignal, task: (access: AccountAccess) => Promise<T>): Promise<T>
}

type Ref = FileAttachmentRef | ImageAttachmentRef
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

  /** Locate even a closed session by its immutable header. Never take cwd, time or identity from an upload. */
  async use<T>(ref: Ref, signal: AbortSignal | undefined, writing: boolean, operation: (file: {
    data: () => AsyncIterable<Uint8Array>
    write: (source: AsyncIterable<Uint8Array>) => Promise<void>
    readonly path: string
  }) => Promise<T>): Promise<T> {
    const scope = this.current()
    const { accountId, sessionId } = scope
    const bound = signal ? AbortSignal.any([signal, scope.signal]) : scope.signal
    const { digest, leaf } = fileKey(ref)
    const directory = this.ctx.get(centralSessionDirectoryKey) as CentralSessionDirectory | undefined
    const owner = directory?.record(accountId, sessionId)
    const service = this.ctx.get('platform.accountFiles') as AccountFiles | undefined
    if (!owner || !service || isAttachmentInputPath(owner.cwd)) unavailable()
    let stage = 'sessionPersistence.stat'
    try {
      bound.throwIfAborted()
      const { header } = await this.ctx.sessionPersistence.stat(SessionId(sessionId), { signal: bound }) ?? {}
      if (!header || header.id !== sessionId || header.origin !== undefined || header.cwd !== owner.cwd
        || !Number.isSafeInteger(header.createdAt) || header.createdAt < 0 || this.current() !== scope) unavailable()
      const ordinary = owner.kind === 'ordinary'
      if (ordinary && !ordinaryService(this.ctx)?.accepts(accountId, sessionId, owner.cwd)) unavailable()
      // The header pins a private chat directory even after the daily working directory rotates.
      const path = ordinary ? posix.join(owner.cwd, posix.basename(leaf))
        : posix.join(attachmentDirectory(owner.cwd, sessionId, header.createdAt), leaf)
      stage = 'platform.accountFiles.withFiles'
      const result = await service.withFiles(accountId, bound, async ({ home, sessionFiles, signal }) => {
        if (!posix.isAbsolute(owner.cwd) || posix.normalize(owner.cwd) !== owner.cwd || !isPathInside(home, owner.cwd)
          || !sessionFiles || this.current() !== scope) unavailable()
        return operation({
          path,
          data: () => sessionFiles.read(path, digest, ref.bytes, signal),
          write: source => {
            stage = 'sessionFiles.write'
            return sessionFiles.write(path, source, digest, ref.bytes, signal)
          },
        })
      })
      if (this.current() !== scope) unavailable()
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
