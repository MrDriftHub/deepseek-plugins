import { posix } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { WorkspaceFileScope } from '@deepseek-ai/dsh-api-workspace-files'
import type {
  OfficeExtension, OfficeKitErrorCode, OfficeKitPriority, OfficeKitSource, RenderedDocumentBytes,
} from '@deepseek-ai/dsh-office-kit'
import { RemoteError, remoteErrorOf, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { officePreviewFileSourceKey, OfficePreviewFileError, type OfficePreviewFileSource } from './account-workspace-files.js'
import { officePreviewEngineKey, type OfficePreviewEngine } from './office-preview-engine.js'
import { deliverOfficeOutput } from './office-output.js'

export const officePreviewAvailability = 'platform.officePreviewAvailability'
const formats = new Set<string>(['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx'] satisfies OfficeExtension[])
const converterFailures = new Set<string>([
  'input-too-large', 'output-too-large', 'invalid-document', 'unsupported-format',
  'invalid-output', 'timeout', 'unavailable', 'failed', 'busy', 'source-changed', 'invalid-request',
] satisfies OfficeKitErrorCode[])

function failed(reason: OfficeKitErrorCode, cause?: unknown): RemoteError<'document-render/failed'> {
  return new RemoteError('document-render/failed', 'Office conversion failed.', { reason }, { cause })
}

/** Satisfy the original strict OfficeKit manifest from the root service scope. */
class AccountOfficePreview extends TypertRemoteService implements OfficePreviewEngine {
  private readonly lifetime = new AbortController()

  constructor(ctx: Context, private readonly engine: OfficePreviewEngine, private readonly files: OfficePreviewFileSource) {
    super(ctx, 'officeKit')
    ctx.effect(() => () => this.lifetime.abort(), 'account office preview')
  }

  get generation() { return this.engine.generation }
  get outputDirectory() { return this.engine.outputDirectory }
  getGeneration(...args: Parameters<OfficePreviewEngine['getGeneration']>) { return this.engine.getGeneration(...args) }
  convert(...args: Parameters<OfficePreviewEngine['convert']>) { return this.engine.convert(...args) }
  renderImages(...args: Parameters<OfficePreviewEngine['renderImages']>) { return this.engine.renderImages(...args) }
  convertTo(...args: Parameters<OfficePreviewEngine['convertTo']>) {
    return deliverOfficeOutput('convert', args[0].output.owner, args[0].format, () => this.engine.convertTo(...args))
  }
  recalculate(...args: Parameters<OfficePreviewEngine['recalculate']>) {
    return deliverOfficeOutput('recalculate', args[0].output.owner, args[0].format, () => this.engine.recalculate(...args))
  }

  async render(
    scope: WorkspaceFileScope, path: string, priority: OfficeKitPriority, signal: AbortSignal,
  ): Promise<RenderedDocumentBytes> {
    const invocation = this.ctx.invocation
    if (invocation === undefined || String(invocation.peer.principal.kind) !== 'dshAccount') {
      throw new RemoteError('remote-access/denied', 'Office preview requires an authenticated account', {
        action: 'officeKit/render', reason: 'account-required',
      })
    }
    const { peer } = invocation
    const cancellation = AbortSignal.any([signal, invocation.signal, peer.signal, this.lifetime.signal])
    try {
      cancellation.throwIfAborted()
      const extension = posix.extname(path).slice(1).toLowerCase()
      if (!formats.has(extension)) throw failed('unsupported-format')
      const source = await this.files.prepare(peer, scope, path, cancellation)
      const result = await this.engine.convert({
        extension: extension as OfficeExtension, priority,
        source: {
          key: source.key as OfficeKitSource['key'],
          version: source.file.version, bytes: source.file.bytes,
          // Per-RPC cancellation belongs to the queue's reader. Another viewer
          // of this same peer may still hold the shared source read.
          read: (upstream, maxBytes) => source.read(AbortSignal.any([upstream, peer.signal, this.lifetime.signal]), maxBytes),
        },
      }, cancellation)
      cancellation.throwIfAborted()
      await source.check(cancellation)
      cancellation.throwIfAborted()
      return { absolutePath: source.file.absolutePath, version: source.file.version, offset: 0, eof: true,
        bytes: result.pdf.byteLength, data: result.pdf, missingFonts: result.missingFonts, generation: result.generation }
    } catch (cause) {
      if (cancellation.aborted) throw new RemoteError('gateway/cancelled', 'The document preview was cancelled.', {}, { cause })
      if (remoteErrorOf(cause) !== undefined) throw cause
      if (cause instanceof OfficePreviewFileError) throw failed(cause.code, cause)
      if (cause instanceof Error && cause.name === 'OfficeKitError' && 'code' in cause
        && typeof cause.code === 'string' && converterFailures.has(cause.code)) throw failed(cause.code as OfficeKitErrorCode, cause)
      throw failed('unavailable', cause)
    }
  }
}

export const name = 'enterprise-office-preview'
export const inject = [officePreviewEngineKey, officePreviewFileSourceKey]

export function apply(ctx: Context): void {
  if (ctx.get('officeKit') !== undefined) throw new Error('Isolate the original OfficeKit before mounting account preview')
  new AccountOfficePreview(ctx, ctx.get(officePreviewEngineKey) as OfficePreviewEngine,
    ctx.get(officePreviewFileSourceKey) as OfficePreviewFileSource)
  ctx.effect(() => ctx.provide(officePreviewAvailability, Object.freeze({ available: true })))
}
