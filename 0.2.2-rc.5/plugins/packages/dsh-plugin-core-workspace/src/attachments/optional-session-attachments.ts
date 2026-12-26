import type { Context } from '@deepseek-ai/cordis'
import type { ImageAttachmentLimits } from '@deepseek-ai/dsh-attachment'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { PromptContentPart } from '@deepseek-ai/dsh-api-session-controller'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'

type ReceiptId = Extract<PromptContentPart, { type: 'file' }>['receiptId']
type AgentResolver = (sessionId: SessionId) => Promise<Agent>
interface NativeFileUploads {
  registerAgentResolver(resolve: AgentResolver): () => void
  resolve(agent: Agent, receipt: ReceiptId): unknown
  bindPrompt(agent: Agent, receipts: readonly ReceiptId[], requestId: string): Disposable & { commit(): void }
  retirePrompt(agent: Agent, requestId: string): void
}

// Stock `/api/file` uses this positive limit when mounting its workspace file reader.
// An empty media type list advertises that attachment admission is unavailable.
const unavailableImageLimits: ImageAttachmentLimits = Object.freeze({
  maxImageBytes: 50 * 1024 * 1024,
  maxImagesPerMessage: 1,
  maxMessageImageBytes: 1,
  maxImagePixels: 1,
  maxImageDimension: 1,
  mediaTypes: [],
})

function attachmentUnavailable(): RemoteError {
  return new RemoteError('gateway/internal', 'The session attachment service is unavailable.', {})
}

/** Supply the stock SessionController's optional attachment calls in its isolated context. */
export function optionalSessionAttachments(source: Context, target: Context, shutdownSignal: AbortSignal): void {
  const attachments = {
    get imageLimits() { return source.get('attachments')?.imageLimits ?? unavailableImageLimits },
    async admitPromptContent(content) {
      const store = source.get('attachments')
      if (store !== undefined) return store.admitPromptContent(content)
      return content.map(part => {
        if (part.type !== 'text') throw attachmentUnavailable()
        return { type: 'text', text: part.text }
      })
    },
    async readImage(ref) {
      const store = source.get('attachments')
      if (store === undefined) throw attachmentUnavailable()
      return store.readImage(ref)
    },
  } satisfies Pick<Context['attachments'], 'imageLimits' | 'admitPromptContent' | 'readImage'>
  const fileUploads = {
    registerAgentResolver(resolve) {
      const registration = source.inject(['fileUploads'], active => {
        const uploads = active.get('fileUploads') as NativeFileUploads
        active.effect(() => uploads.registerAgentResolver(resolve), 'register the native Session upload resolver')
      })
      return () => registration.dispose()
    },
    resolve(...args) {
      const uploads = source.get('fileUploads') as NativeFileUploads | undefined
      if (uploads === undefined) throw attachmentUnavailable()
      return uploads.resolve(...args)
    },
    bindPrompt(agent, receipts, requestId) {
      shutdownSignal.throwIfAborted()
      const uploads = source.get('fileUploads') as NativeFileUploads | undefined
      if (uploads !== undefined) return uploads.bindPrompt(agent, receipts, requestId)
      if (receipts.length !== 0) throw attachmentUnavailable()
      return { commit() {}, [Symbol.dispose]() {} }
    },
    retirePrompt(...args) { (source.get('fileUploads') as NativeFileUploads | undefined)?.retirePrompt(...args) },
  } satisfies NativeFileUploads
  target.provide('attachments', attachments as Context['attachments'])
  target.provide('fileUploads', fileUploads)
}
