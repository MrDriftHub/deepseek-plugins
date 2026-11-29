/**
 * HTTP surface for the composer's enhancer.
 *
 * One same-origin prefix owns four endpoints:
 * - `GET /config` reports the behaviour switches the browser half needs.
 * - `POST /enhance` rewrites the current draft (the Tab gesture and the button).
 * - `POST /suggest` proposes the next message from the conversation alone (hover).
 * - `GET /settings` and `POST /settings` read and update central settings.
 *
 * The route never sends a message and never writes the draft itself: the client
 * owns `setDraft`, so nothing reaches the Session log without the user's action.
 * @module prompt-enhancer/routes
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  EnhanceError,
  enhanceWithLlm,
  suggestWithLlm,
  type LlmChunk,
  type LlmRequest,
  type ModelSelection,
} from './enhance.js'
import { rejectUntrustedRequest } from './http-guard.js'
import type { HistoryEntry } from './prompt.js'
import type { FieldOp } from './types.js'

/** The route shape accepted by the Host web server. */
export interface WebRoute {
  kind: 'exact' | 'prefix'
  path: string
  auth?: 'anonymous'
  handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>
}

/** Execution policy shared with the plugin entry. */
export interface RouteConfig {
  readonly maxInputChars: number
  readonly maxOutputTokens: number
  readonly temperature: number
  readonly timeoutMs: number
  readonly includeHistory: boolean
  readonly historyMessages: number
  readonly historyMessageChars: number
  /** Already resolved: a nonblank custom rewrite instruction or the built-in one. */
  readonly systemPrompt: string
  /** Already resolved: a nonblank custom hover instruction or the built-in one. */
  readonly suggestPrompt: string
  /** Built-in rewrite instruction, offered to the settings form as its placeholder. */
  readonly defaultSystemPrompt: string
  /** Built-in hover instruction for the current ceiling, offered as a placeholder. */
  readonly defaultSuggestPrompt: string
  /** Character ceiling for one hover suggestion. */
  readonly maxSuggestChars: number
  /** Whether the browser half may suggest on hover. */
  readonly hoverSuggest: boolean
  /** Hover dwell before the suggestion request, in milliseconds. */
  readonly hoverDelayMs: number
  /** Whether Tab over a nonblank draft starts a rewrite. */
  readonly enhanceOnTab: boolean
}

/** Central services and policy used by the route. */
export interface RouteDeps {
  readonly prefix: string
  readonly signal: AbortSignal
  /** Live policy snapshot, read once per request. */
  readonly config: () => RouteConfig
  readonly stream: (request: LlmRequest) => AsyncIterable<LlmChunk>
  readonly central: CentralRoute
}

export type Capability = 'system.self.access' | 'platform.settings.read' | 'platform.settings.write'

interface RequestAuthority {
  readonly signal: AbortSignal
  check(): void
  release(): Promise<void>
}

export interface CentralRoute {
  authorize(req: IncomingMessage, capability: Capability): RequestAuthority
  selection(): ModelSelection | undefined
  defaultSelection(): ModelSelection | undefined
  readSettings(): { value: Record<string, unknown>; revision: number; writable: boolean }
  mutateSettings(ops: readonly FieldOp[], revision: number, check: () => void): Promise<void>
}

/** The endpoint a request addressed. */
type Action = 'config' | 'enhance' | 'suggest' | 'settings'

/** A request failure with a stable HTTP status and JSON code. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'HttpError'
  }
}

/** Read a JSON object body under a byte ceiling; an empty body is an empty object. */
async function readBody(req: IncomingMessage, maxBytes: number): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > maxBytes) throw new HttpError(413, 'too_large', '请求体超过上限')
    chunks.push(Buffer.from(chunk))
  }
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (text === '') return {}
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new HttpError(400, 'invalid_body', '请求体不是合法 JSON')
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpError(400, 'invalid_body', '请求体必须是 JSON 对象')
  }
  return value as Record<string, unknown>
}

function writeJson(res: ServerResponse, status: number, value: unknown): void {
  if (res.destroyed) return
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  })
  res.end(body)
}

function failure(res: ServerResponse, status: number, code: string, error: string): void {
  writeJson(res, status, { ok: false, code, error })
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')
}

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

/** Map a thrown failure to the response the client renders. */
function failFromError(res: ServerResponse, error: unknown): void {
  if (error instanceof HttpError) {
    failure(res, error.status, error.code, error.message)
    return
  }
  if (error instanceof EnhanceError) {
    const status = error.code === 'llm_error' ? 502
      : error.code === 'aborted' ? 499
        : 422
    failure(res, status, error.code, error.message)
    return
  }
  if (isAbortError(error)) {
    const timedOut = error instanceof Error && error.name === 'TimeoutError'
    failure(res, timedOut ? 504 : 499, timedOut ? 'timeout' : 'aborted', timedOut ? '请求超时，请重试' : '请求已取消')
    return
  }
  console.error('[prompt-enhancer] unexpected failure', error)
  failure(res, 500, 'internal_error', '优化服务内部错误')
}

/** Resolve which endpoint the request path names, or undefined when it is foreign. */
function actionOf(req: IncomingMessage, prefix: string): Action | undefined {
  const pathname = new URL(req.url ?? '/', 'http://plugin.invalid').pathname
  if (!pathname.startsWith(prefix)) return undefined
  const rest = pathname.slice(prefix.length).replace(/\/+$/u, '')
  if (rest === '/config') return 'config'
  if (rest === '/enhance') return 'enhance'
  if (rest === '/suggest') return 'suggest'
  if (rest === '/settings') return 'settings'
  return undefined
}

/** Build the `/plugins/prompt-enhancer` prefix route. */
export function enhancerRoute(deps: RouteDeps): WebRoute {
  return {
    kind: 'prefix',
    path: deps.prefix,
    auth: 'anonymous',
    handler: (req, res) => handle(deps, req, res),
  }
}

async function handle(deps: RouteDeps, req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (rejectUntrustedRequest(req, res)) return
  const action = actionOf(req, deps.prefix)
  if (action === undefined) {
    failure(res, 404, 'not_found', '未知的优化接口')
    return
  }
  let authority: RequestAuthority | undefined
  try {
    const capability = action === 'settings'
      ? req.method === 'GET' ? 'platform.settings.read' : 'platform.settings.write'
      : 'system.self.access'
    authority = deps.central.authorize(req, capability)
    if (action === 'config') {
      handleConfig(deps, req, res)
    } else if (action === 'settings') {
      await handleSettings(deps.central, authority, req, res)
    } else {
      await handleModelCall(deps, req, res, action, authority)
    }
  } catch (error) {
    failFromError(res, error)
  } finally {
    await authority?.release()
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

async function handleSettings(
  central: CentralRoute, authority: RequestAuthority, req: IncomingMessage, res: ServerResponse,
): Promise<void> {
  const method = (req.method ?? 'GET').toUpperCase()
  if (method === 'GET') {
    writeJson(res, 200, { ok: true, ...central.readSettings() })
    return
  }
  if (method !== 'POST') throw new HttpError(405, 'method_not_allowed', '只支持 GET 或 POST')
  const { revision, ops } = await readBody(req, 128 * 1024)
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0 || !Array.isArray(ops)) {
    throw new HttpError(400, 'invalid_settings', '无效的设置变更')
  }
  await central.mutateSettings(ops, revision, () => authority.check())
  authority.check()
  writeJson(res, 200, { ok: true, ...central.readSettings() })
}

/** Report the browser half's switches; the client renders them without a second source. */
function handleConfig(deps: RouteDeps, req: IncomingMessage, res: ServerResponse): void {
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
    defaultSystemPrompt: config.defaultSystemPrompt,
    defaultSuggestPrompt: config.defaultSuggestPrompt,
    historyMessages: config.includeHistory ? config.historyMessages : 0,
    historyMessageChars: config.historyMessageChars,
  })
}

async function handleModelCall(
  deps: RouteDeps,
  req: IncomingMessage,
  res: ServerResponse,
  action: 'enhance' | 'suggest',
  authority: RequestAuthority,
): Promise<void> {
  const requestAbort = new AbortController()
  const onClose = (): void => {
    if (!res.writableEnded) requestAbort.abort()
  }
  res.once('close', onClose)
  const config = deps.config()
  const timeout = config.timeoutMs > 0 ? AbortSignal.timeout(config.timeoutMs) : undefined
  const linked = linkSignals([deps.signal, requestAbort.signal, authority.signal, timeout])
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
      writeJson(res, 200, { ok: true, text: '' })
      return
    }
    const selection = deps.central.selection() ?? context.selection ?? deps.central.defaultSelection()
    if (selection === undefined) throw new HttpError(409, 'no_model', '当前会话没有可用的模型，请先选择模型')

    if (action === 'enhance') {
      const text = typeof body.text === 'string' ? body.text : ''
      if (text.trim() === '') throw new HttpError(400, 'text_empty', '草稿为空，无法优化')
      if (text.length > config.maxInputChars) {
        throw new HttpError(400, 'text_too_long', `草稿超过 ${config.maxInputChars} 字符上限`)
      }
      const attachments = typeof body.attachments === 'number' && Number.isFinite(body.attachments) && body.attachments > 0
        ? Math.floor(body.attachments)
        : 0
      const enhanced = await enhanceWithLlm({
        text,
        history: context.history,
        attachments,
        selection,
        systemPrompt: config.systemPrompt,
        maxOutputTokens: config.maxOutputTokens,
        temperature: config.temperature,
        signal: linked.signal,
        stream: deps.stream,
      })
      authority.check()
      writeJson(res, 200, { ok: true, text: enhanced, provider: selection.provider, model: selection.model })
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
      stream: deps.stream,
    })
    authority.check()
    writeJson(res, 200, { ok: true, text: suggestion, provider: selection.provider, model: selection.model })
  } finally {
    linked.dispose()
    res.off('close', onClose)
  }
}
