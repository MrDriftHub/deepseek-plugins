import type { PromptAudit } from '../audit.js'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { HistoryEntry, ModelSelection } from '../../contracts/composer.js'
import type { RequestAuthority } from '../access/authorize.js'
import type { RouteDeps } from '../http/routes.js'
import type { RouteConfig } from '../optimization/config.js'
import { HttpError } from '../http/error.js'
import { readBody, writeJson, failure } from '../http/protocol.js'
import { enhanceWithLlm } from '../optimization/rewrite.js'
import { suggestWithLlm } from '../optimization/suggest.js'

/** Combine caller, lifetime, and timeout signals and remove every listener afterwards. */
function linkSignals(signals: readonly (AbortSignal | undefined)[]): { signal: AbortSignal; dispose(): void } {
  const controller = new AbortController()
  const present = signals.filter((signal): signal is AbortSignal => signal !== undefined)
  const onAbort = (event: Event): void => {
    const source = event.target
    controller.abort(source instanceof AbortSignal ? source.reason : undefined)
  }
  for (const signal of present) {
    if (signal.aborted) {
      controller.abort(signal.reason)
      break
    }
    signal.addEventListener('abort', onAbort, { once: true })
  }
  return {
    signal: controller.signal,
    dispose: () => {
      for (const signal of present) signal.removeEventListener('abort', onAbort)
    },
  }
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

/** The browser offers text from its current authorized binding. Treat it as request input. */
function readContext(value: unknown, config: RouteConfig): { selection?: ModelSelection; history: readonly HistoryEntry[] } {
  const context = object(value)
  const selected = object(context?.selection)
  const id = (field: unknown): string | undefined =>
    typeof field === 'string' && field.length <= 256 && field.trim() !== '' ? field.trim() : undefined
  const provider = id(selected?.provider)
  const model = id(selected?.model)
  const reasoningEffort = id(selected?.reasoningEffort)
  const selection = provider !== undefined && model !== undefined
    ? { provider, model, ...(reasoningEffort !== undefined && { reasoningEffort }) }
    : undefined
  const history: HistoryEntry[] = []
  if (config.includeHistory && config.historyMessages > 0 && Array.isArray(context?.history)) {
    for (const candidate of context.history.slice(-config.historyMessages)) {
      const entry = object(candidate)
      if ((entry?.role !== 'user' && entry?.role !== 'assistant') || typeof entry.text !== 'string') continue
      const text = entry.text.trim().slice(0, config.historyMessageChars)
      if (text !== '') history.push({ role: entry.role, text })
    }
  }
  return { ...(selection !== undefined && { selection }), history }
}

/** Report the browser half's switches; the client renders them without a second source. */
export function handleConfig(deps: RouteDeps, req: IncomingMessage, res: ServerResponse): void {
  if ((req.method ?? 'GET').toUpperCase() !== 'GET') {
    failure(res, 405, 'method_not_allowed', '只支持 GET')
    return
  }
  const config = deps.config()
  writeJson(res, 200, {
    ok: true,
    hoverSuggest: config.hoverSuggest,
    hoverDelayMs: config.hoverDelayMs,
    enhanceOnTab: config.enhanceOnTab,
    maxInputChars: config.maxInputChars,
    maxSuggestChars: config.maxSuggestChars,
    timeoutMs: config.timeoutMs,
    historyMessages: config.includeHistory ? config.historyMessages : 0,
    historyMessageChars: config.historyMessageChars,
  })
}

export async function handleModelCall(
  deps: RouteDeps,
  req: IncomingMessage,
  res: ServerResponse,
  action: 'enhance' | 'suggest',
  authority: RequestAuthority,
  audit: PromptAudit = {},
): Promise<void> {
  const requestAbort = new AbortController()
  const onClose = (): void => {
    if (!res.writableEnded) requestAbort.abort()
  }
  res.once('close', onClose)
  const config = deps.config()
  const timeout = config.timeoutMs > 0 ? AbortSignal.timeout(config.timeoutMs) : undefined
  const linked = linkSignals([deps.signal, requestAbort.signal, authority.signal, timeout])
  let modelText = ''
  const stream: RouteDeps['stream'] = async function* (request) {
    for await (const chunk of deps.stream(request)) {
      if (chunk.type === 'text-delta' && typeof chunk.text === 'string') modelText += chunk.text
      yield chunk
    }
  }
  try {
    deps.signal.throwIfAborted()
    if ((req.method ?? 'GET').toUpperCase() !== 'POST') {
      throw new HttpError(405, 'method_not_allowed', '只支持 POST')
    }

    const maxHistory = config.includeHistory ? config.historyMessages * config.historyMessageChars : 0
    const maxBytes = Math.max(16 * 1024, (config.maxInputChars + maxHistory) * 6 + 8192)
    const body = await readBody(req, maxBytes)
    authority.check()
    const context = readContext(body.context, config)
    if (action === 'suggest' && context.history.length === 0) {
      audit.requestData = { history: [] }
      audit.responseData = { ok: true, text: '', skipped: 'no_history' }
      writeJson(res, 200, { ok: true, text: '' })
      return
    }
    const selection = deps.selection() ?? context.selection ?? deps.defaultSelection()
    const request = { history: context.history, selection, temperature: config.temperature, maxTokens: config.maxOutputTokens }
    audit.requestData = request
    if (selection === undefined) throw new HttpError(409, 'no_model', '当前会话没有可用的模型，请先选择模型')

    if (action === 'enhance') {
      const text = typeof body.text === 'string' ? body.text : ''
      if (text.trim() === '') throw new HttpError(400, 'text_empty', '输入内容为空，无法优化')
      if (text.length > config.maxInputChars) {
        throw new HttpError(400, 'text_too_long', `输入内容超过 ${config.maxInputChars} 字符上限`)
      }
      const attachments = typeof body.attachments === 'number' && Number.isFinite(body.attachments) && body.attachments > 0
        ? Math.floor(body.attachments)
        : 0
      audit.requestData = { ...request, text, attachmentCount: attachments }
      const enhanced = await enhanceWithLlm({
        text,
        history: context.history,
        attachments,
        selection,
        systemPrompt: config.systemPrompt,
        maxOutputTokens: config.maxOutputTokens,
        temperature: config.temperature,
        signal: linked.signal,
        stream,
      })
      authority.check()
      audit.responseData = { ok: true, text: enhanced, provider: selection.provider, model: selection.model }
      writeJson(res, 200, audit.responseData)
      return
    }

    const suggestion = await suggestWithLlm({
      history: context.history,
      selection,
      systemPrompt: config.suggestPrompt,
      maxOutputTokens: config.maxOutputTokens,
      temperature: config.temperature,
      maxSuggestChars: config.maxSuggestChars,
      signal: linked.signal,
      stream,
    })
    authority.check()
    audit.responseData = { ok: true, text: suggestion, provider: selection.provider, model: selection.model }
    writeJson(res, 200, audit.responseData)
  } finally {
    if (modelText && modelText !== (audit.responseData as { text?: string } | undefined)?.text) {
      audit.responseData = { ...audit.responseData, modelText }
    }
    linked.dispose()
    res.off('close', onClose)
  }
}
