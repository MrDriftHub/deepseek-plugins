import type { ModelSelection } from '../../contracts/composer.js'
import type { Context } from '../../contracts/runtime.js'
import { HttpError } from '../http/error.js'

/** The model-visible part of one request message. */
export interface LlmRequestMessage {
  readonly role: 'user'
  readonly content: readonly { readonly type: 'text'; readonly text: string }[]
}

/** The request shape forwarded to the Host LLM service. */
export interface LlmRequest {
  readonly provider: string
  readonly model: string
  readonly reasoningEffort?: string
  readonly system: string
  readonly messages: readonly LlmRequestMessage[]
  readonly maxTokens: number
  readonly temperature: number
  readonly signal: AbortSignal
}

/** Terminal reason reported by the LLM service. */
export interface LlmFinish {
  readonly kind: string
  readonly failure?: { readonly message?: string }
}

/** The chunk subset this plugin consumes; other chunk types are ignored. */
export interface LlmChunk {
  readonly type: string
  readonly text?: string
  readonly reason?: LlmFinish
}

/** Stable failure codes surfaced by the HTTP route and the client. */
export type EnhanceErrorCode =
  | 'llm_error'
  | 'aborted'
  | 'output_empty'
  | 'output_too_long'
  | 'output_truncated'

/** A failure that the route can map to a stable status and JSON body. */
export class EnhanceError extends Error {
  constructor(
    readonly code: EnhanceErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'EnhanceError'
  }
}

/** The streaming model face both calls need. */
export type StreamFn = (request: LlmRequest) => AsyncIterable<LlmChunk>

/** Route, limits, and cancellation shared by both calls. */
export interface CallOptions {
  readonly selection: ModelSelection
  readonly systemPrompt: string
  readonly maxOutputTokens: number
  readonly temperature: number
  readonly signal: AbortSignal
  readonly stream: StreamFn
}

/** Build the Host request around one already-framed user message. */
function buildRequest(options: CallOptions, content: string): LlmRequest {
  return {
    provider: options.selection.provider,
    model: options.selection.model,
    ...(options.selection.reasoningEffort === undefined
      ? {}
      : { reasoningEffort: options.selection.reasoningEffort }),
    system: options.systemPrompt,
    messages: [{ role: 'user', content: [{ type: 'text', text: content }] }],
    maxTokens: options.maxOutputTokens,
    temperature: options.temperature,
    signal: options.signal,
  }
}

/**
 * Stream one call to completion and map every terminal failure to an
 * {@link EnhanceError}. Cancellation propagates as the signal's own reason.
 * @param options - route and cancellation.
 * @param content - the framed user message.
 * @param truncatedMessage - text reported when the model hit its token ceiling.
 * @returns the concatenated reply.
 */
export async function collect(options: CallOptions, content: string, truncatedMessage: string): Promise<string> {
  let raw = ''
  let finish: LlmFinish | undefined
  try {
    for await (const chunk of options.stream(buildRequest(options, content))) {
      options.signal.throwIfAborted()
      if (chunk.type === 'text-delta' && typeof chunk.text === 'string') raw += chunk.text
      else if (chunk.type === 'finish') finish = chunk.reason
    }
  } catch (error) {
    if (options.signal.aborted) throw error
    throw new EnhanceError('llm_error', error instanceof Error ? error.message : String(error))
  }
  options.signal.throwIfAborted()

  if (finish?.kind === 'error') {
    throw new EnhanceError('llm_error', finish.failure?.message ?? '模型调用失败')
  }
  if (finish?.kind === 'aborted') {
    throw new EnhanceError('aborted', finish.failure?.message ?? '模型调用已取消')
  }
  if (finish?.kind === 'max-tokens') {
    throw new EnhanceError('output_truncated', truncatedMessage)
  }
  return raw
}

/**
 * Take the prompt out of a model reply: trim, remove a repeated `<message>`
 * wrapper, and unwrap a whole-answer `text`/`markdown` fence. Other fences
 * are preserved because they may belong to code the author wants to keep.
 * @param raw - the complete streamed reply.
 * @returns the candidate prompt.
 */
export function normalizeEnhancedOutput(raw: string): string {
  let text = raw.trim()
  text = text.replace(/^<message>\s*/iu, '').replace(/\s*<\/message>$/iu, '').trim()
  const fence = /^```(?:text|markdown|md)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/iu.exec(text)
  if (fence !== null && fence[1] !== undefined) text = fence[1].trim()
  return text
}

interface NativeModels {
  listProviders(): readonly { readonly id: string }[]
  listModels(provider: string): Promise<readonly { readonly id: string }[]>
  stream(request: LlmRequest): AsyncIterable<LlmChunk>
}

export async function* streamModel(ctx: Context, request: LlmRequest): AsyncGenerator<LlmChunk> {
  const models = ctx.get('llm') as NativeModels | undefined
  if (!models) throw new HttpError(503, 'model_unavailable', '中央模型服务暂未就绪')
  request.signal.throwIfAborted()
  if (!models.listProviders().some(provider => provider.id === request.provider)
    || !(await models.listModels(request.provider)).some(model => model.id === request.model)) {
    throw new HttpError(409, 'no_model', '当前会话没有可用的模型，请先选择模型')
  }
  request.signal.throwIfAborted()
  yield* models.stream(request)
}

/** Default-model settings face. */
interface DefaultModelLike {
  currentSelection(): ModelSelection
}

export function configuredSelection(provider: string, model: string, reasoningEffort: string): ModelSelection | undefined {
  const trimmedProvider = provider.trim()
  const trimmedModel = model.trim()
  if (trimmedProvider === '' || trimmedModel === '') return undefined
  const effort = reasoningEffort.trim()
  return effort === '' ? { provider: trimmedProvider, model: trimmedModel } : { provider: trimmedProvider, model: trimmedModel, reasoningEffort: effort }
}

export function defaultSelection(ctx: Context): ModelSelection | undefined {
  const defaults = ctx.get('agentDefaultModel') as DefaultModelLike | undefined
  const current = defaults?.currentSelection()
  return current?.provider && current.model ? current : undefined
}
