import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { Context } from '@deepseek-ai/cordis'
import {
  AttachmentError, AttachmentStore, type FileAttachmentRef, type ImageAttachmentRef, type ImageRequestTarget,
  type SaveFileAttachment, type SaveFileStreamAttachment, type SaveImageAttachment,
} from '@deepseek-ai/dsh-attachment'
import { LocalAttachmentStore, commitPreparedImageFile } from '@deepseek-ai/dsh-attachment-local'
import type { AttachmentScope } from './attachment-scope.js'
import { SessionFilesAccess } from './session-files.js'

// Use the public codec and stream admission policy. Only the workspace keeps a permanent copy.
async function scratch() {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-attachment-'))
  const ctx = new Context()
  const close = async () => {
    try { await ctx.fiber.dispose() }
    finally { await rm(directory, { recursive: true, force: true }) }
  }
  try {
    return { local: new LocalAttachmentStore(ctx, { dshHome: directory }), close }
  } catch (error) {
    await close()
    throw error
  }
}

async function temporary<T>(task: (local: LocalAttachmentStore) => Promise<T>) {
  const { local, close } = await scratch()
  try { return await task(local) }
  finally { await close() }
}

async function* bytes(data: Uint8Array) { yield data }

export class WorkspaceAttachments extends AttachmentStore {
  readonly accountScopedAttachments = 1
  readonly imageLimits: AttachmentStore['imageLimits']
  private readonly files: SessionFilesAccess
  private readonly projections = new WeakMap<AttachmentScope, LocalAttachmentStore>()

  constructor(ctx: Context) {
    super(ctx)
    this.files = new SessionFilesAccess(ctx)
    const policy = new Context()
    this.imageLimits = new LocalAttachmentStore(policy, {}).imageLimits
    ctx.effect(() => () => policy.fiber.dispose(), 'workspace image limits')
  }

  override async validateImage(input: SaveImageAttachment) {
    this.files.current()
    return temporary(local => local.validateImage(input))
  }

  override async saveImage(input: SaveImageAttachment) { return (await this.saveImages([input]))[0] }

  override async saveImages(inputs: readonly SaveImageAttachment[]) {
    this.files.current()
    return temporary(async local => {
      const refs = await local.saveImages(inputs)
      for (const ref of refs) {
        const { data } = await local.readImage(ref)
        await this.files.use(ref, undefined, true, file => file.write(bytes(data)))
      }
      return refs
    })
  }

  private async restoreImage(local: LocalAttachmentStore, ref: ImageAttachmentRef, signal?: AbortSignal) {
    if (ref.bytes > this.imageLimits.maxImageBytes) throw new AttachmentError('Invalid image size.', 'INVALID_ATTACHMENT_REF')
    await this.files.use(ref, signal, false, async file => {
      const chunks: Buffer[] = []
      for await (const chunk of file.data()) chunks.push(Buffer.from(chunk))
      await commitPreparedImageFile(local.root, { ref, data: Buffer.concat(chunks) })
    })
  }

  override readImage(ref: ImageAttachmentRef, signal?: AbortSignal) {
    return temporary(async local => {
      await this.restoreImage(local, ref, signal)
      return local.readImage(ref, signal)
    })
  }

  override readImageRequest(ref: ImageAttachmentRef, target: ImageRequestTarget, signal?: AbortSignal) {
    return temporary(async local => {
      await this.restoreImage(local, ref, signal)
      return local.readImageRequest(ref, target, signal)
    })
  }

  override saveFile(input: SaveFileAttachment) {
    return this.saveFileStream({ name: input.name, data: bytes(input.data) })
  }

  override async saveFileStream(input: SaveFileStreamAttachment) {
    const scope = this.files.current()
    const signal = input.signal ? AbortSignal.any([scope.signal, input.signal]) : scope.signal
    return temporary(async local => {
      const ref = await local.saveFileStream({ ...input, signal })
      await this.files.use(ref, signal, true, file => file.write(local.readFileStream(ref, signal)))
      return ref
    })
  }

  override async *readFileStream(ref: FileAttachmentRef, signal?: AbortSignal) {
    // Keep the account handle alive exactly as long as the HTTP consumer reads.
    const done = new AbortController()
    const bound = signal ? AbortSignal.any([done.signal, signal]) : done.signal
    const stream = new PassThrough()
    const transfer = this.files.use(ref, bound, false, async file => {
      await pipeline(file.data(), stream, { end: false, signal: bound })
    }).then(() => { stream.end() }, error => { stream.destroy(error) })
    try { yield* stream }
    finally { done.abort(); await transfer }
  }

  override fileHostPath(ref: FileAttachmentRef) {
    const scope = this.ctx.get('platform.attachmentScope') as { current(): AttachmentScope | undefined } | undefined
    const current = scope?.current()
    return current && this.projections.get(current)?.fileHostPath(ref)
  }

  /** The native LLM maps a real, verified host file to a path in the execution environment. */
  async project(scope: AttachmentScope, refs: Iterable<FileAttachmentRef>, cwd: string) {
    const paths = new Map<string, string>()
    const { local, close } = await scratch()
    const dispose = async () => {
      this.projections.delete(scope)
      await close()
    }
    try {
      if (this.files.current() !== scope) throw new AttachmentError('Invalid session.', 'ATTACHMENT_READ_FAILED')
      this.projections.set(scope, local)
      for (const ref of refs) {
        scope.signal.throwIfAborted()
        try {
          await this.files.use(ref, scope.signal, false, async file => {
            const stored = await local.saveFileStream({ data: file.data(), name: ref.name, signal: scope.signal })
            if (stored.attachmentId !== ref.attachmentId || stored.bytes !== ref.bytes || stored.name !== ref.name) return
            const path = await file.forTools(() => local.readFileStream(ref, scope.signal))
            paths.set(local.fileHostPath(ref), path)
          }, cwd)
        } catch {
          scope.signal.throwIfAborted()
          this.ctx.logger.debug('Attachment is unavailable for this request')
        }
      }
      return { paths, dispose }
    } catch (error) {
      await dispose()
      throw error
    }
  }
}
