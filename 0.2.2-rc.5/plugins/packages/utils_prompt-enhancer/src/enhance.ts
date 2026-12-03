/**
 * One-shot model calls. The caller supplies the route, history, and stream
 * function; this module owns framing, chunk collection, finish handling, and
 * output validation for both the Tab rewrite and the hover suggestion. Keeping
 * it free of Cordis/HTTP imports lets the unit suite drive it with a fake stream.
 * @module prompt-enhancer/enhance
 */
import {
  buildSuggestionContent,
  buildUserContent,
  normalizeEnhancedOutput,
  normalizeSuggestion,
  outputRejection,
  suggestionRejection,
  type HistoryEntry,
} from './prompt.js'

/** A resolved provider/model route, with an optional explicit effort. */
export interface ModelSelection {
  readonly provider: string
  readonly model: string
  readonly reasoningEffort?: string
}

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
interface CallOptions {
  readonly selection: ModelSelection
  readonly systemPrompt: string
  readonly maxOutputTokens: number
  readonly temperature: number
  readonly signal: AbortSignal
  readonly stream: StreamFn
}

/** Everything one rewrite call needs, injected so tests can replace the model. */
export interface EnhanceOptions extends CallOptions {
  readonly text: string
  readonly history: readonly HistoryEntry[]
  /** Images or files already attached to the draft. */
  readonly attachments?: number
}

/** Everything one hover-suggestion call needs. */
export interface SuggestOptions extends CallOptions {
  readonly history: readonly HistoryEntry[]
  readonly maxSuggestChars: number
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
async function collect(options: CallOptions, content: string, truncatedMessage: string): Promise<string> {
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
 * Ask the model to rewrite the draft and return the validated replacement.
 * @param options - draft, history, route, limits, and cancellation.
 * @returns the prompt that should replace the draft.
 * @throws {EnhanceError} for a terminal model failure, truncation, or an unusable reply.
 */
export async function enhanceWithLlm(options: EnhanceOptions): Promise<string> {
  const raw = await collect(
    options,
    buildUserContent(options.text, options.history, options.attachments ?? 0),
    '优化结果因长度上限被截断，请重试或缩短草稿',
  )
  const output = normalizeEnhancedOutput(raw)
  const rejection = outputRejection(options.text, output)
  if (rejection !== null) throw new EnhanceError(rejection.code as EnhanceErrorCode, rejection.message)
  return output
}

/**
 * Ask the model for the message the author is most likely to send next.
 * @param options - history, route, limits, and cancellation.
 * @returns the suggested message.
 * @throws {EnhanceError} when the reply is empty, unusable, or fails.
 */
export async function suggestWithLlm(options: SuggestOptions): Promise<string> {
  const raw = await collect(
    options,
    buildSuggestionContent(options.history),
    '建议因长度上限被截断，请重试',
  )
  const output = normalizeSuggestion(raw)
  const rejection = suggestionRejection(output, options.maxSuggestChars)
  if (rejection !== null) throw new EnhanceError(rejection.code as EnhanceErrorCode, rejection.message)
  return output
}
