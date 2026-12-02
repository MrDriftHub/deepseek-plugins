/**
 * The browser half uses same-origin requests to the central plugin.
 * @module prompt-enhancer/client/api
 */
import type { FieldOp } from '../types'
import type { WorkspaceContext } from './session-context'
import type { SettingsSnapshot } from './SettingsPage'

/** Host route prefix; keep in step with `ROUTE_PREFIX` in `src/index.ts`. */
const BASE = '/plugins/prompt-enhancer'

/** Behaviour switches read once per composer mount. */
export interface EnhancerConfig {
  readonly historyMessages: number
  readonly historyMessageChars: number
  readonly hoverSuggest: boolean
  readonly hoverDelayMs: number
  readonly enhanceOnTab: boolean
  readonly maxInputChars: number
  readonly maxSuggestChars: number
  readonly timeoutMs: number
  /** Built-in rewrite instruction, shown as the settings placeholder. */
  readonly systemPromptDefault: string
  /** Built-in hover instruction, shown as the settings placeholder. */
  readonly suggestPromptDefault: string
}

/** Conservative fallback when the config endpoint is unreachable. */
export const DEFAULT_CONFIG: EnhancerConfig = {
  historyMessages: 0,
  historyMessageChars: 0,
  hoverSuggest: true,
  hoverDelayMs: 2500,
  enhanceOnTab: true,
  maxInputChars: 12_000,
  maxSuggestChars: 200,
  timeoutMs: 60_000,
  systemPromptDefault: '',
  suggestPromptDefault: '',
}

/** A request failure carrying the Host's stable code and diagnostic. */
export class EnhanceRequestError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = 'EnhanceRequestError'
  }
}

/** Choose localized public feedback without relaying the Host's diagnostics. */
export function requestFailureKey(reason: unknown, fallback: string): string {
  if (!(reason instanceof EnhanceRequestError)) return fallback
  switch (reason.code) {
    case 'authentication_required': return 'error.authenticationRequired'
    case 'forbidden': return 'error.forbidden'
    case 'no_model': return 'error.noModel'
    case 'text_too_long': return 'error.textTooLong'
    case 'rate_limited': return 'error.rateLimited'
    case 'settings_read_only': return 'settings.readOnly'
    case 'settings_conflict': return 'settings.conflict'
    default: return fallback
  }
}

/**
 * One JSON exchange with a Host endpoint.
 * @param path - endpoint below {@link BASE}.
 * @param init - fetch options, including the abort signal.
 * @returns the decoded response object.
 * @throws {EnhanceRequestError} for a network, HTTP, or envelope failure.
 */
async function exchange(path: string, init: RequestInit): Promise<Record<string, unknown>> {
  const signal = init.signal ?? undefined
  const response = await fetch(`${BASE}${path}`, init).catch((error: unknown) => {
    if (signal?.aborted === true) throw error
    throw new EnhanceRequestError('network_error', '无法连接优化服务', 0)
  })
  let value: unknown
  try {
    value = await response.json()
  } catch {
    throw new EnhanceRequestError('bad_response', '优化服务返回了无法解析的内容', response.status)
  }
  const body = value as Record<string, unknown> | null
  if (!response.ok || body === null || body.ok !== true) {
    const code = typeof body?.code === 'string' ? body.code : 'http_error'
    const message = typeof body?.error === 'string' && body.error !== '' ? body.error : `HTTP ${response.status}`
    throw new EnhanceRequestError(code, message, response.status)
  }
  return body
}

/**
 * Read the Host's behaviour switches.
 * @param signal - mount cancellation.
 * @returns the switches, or the conservative defaults when the read fails.
 */
export async function readEnhancerConfig(signal: AbortSignal): Promise<EnhancerConfig> {
  try {
    const body = await exchange('/config', { method: 'GET', signal })
    return {
      historyMessages: typeof body.historyMessages === 'number' ? body.historyMessages : 0,
      historyMessageChars: typeof body.historyMessageChars === 'number' ? body.historyMessageChars : 0,
      hoverSuggest: body.hoverSuggest !== false,
      hoverDelayMs: typeof body.hoverDelayMs === 'number' ? body.hoverDelayMs : DEFAULT_CONFIG.hoverDelayMs,
      enhanceOnTab: body.enhanceOnTab !== false,
      maxInputChars: typeof body.maxInputChars === 'number' ? body.maxInputChars : DEFAULT_CONFIG.maxInputChars,
      maxSuggestChars: typeof body.maxSuggestChars === 'number' ? body.maxSuggestChars : DEFAULT_CONFIG.maxSuggestChars,
      timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : DEFAULT_CONFIG.timeoutMs,
      systemPromptDefault: typeof body.defaultSystemPrompt === 'string' ? body.defaultSystemPrompt : '',
      suggestPromptDefault: typeof body.defaultSuggestPrompt === 'string' ? body.defaultSuggestPrompt : '',
    }
  } catch {
    // The composer must keep working when the route is absent or slow.
    return DEFAULT_CONFIG
  }
}

/**
 * Ask the central plugin to rewrite one draft.
 * @param context - the model choice and text offered by the composer.
 * @param text - the draft to rewrite.
 * @param attachments - images or files already attached to the draft.
 * @param signal - request cancellation.
 * @returns the replacement prompt.
 */
export async function enhancePrompt(
  context: WorkspaceContext,
  text: string,
  attachments: number,
  signal: AbortSignal,
): Promise<string> {
  const body = await exchange('/enhance', {
    method: 'POST',
    signal,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ context, text, attachments }),
  })
  return typeof body.text === 'string' ? body.text : ''
}

/**
 * Ask the central plugin for a suggested next message.
 * @param context - the model choice and text offered by the composer.
 * @param signal - request cancellation.
 * @returns the suggested message, or an empty string when there is nothing to suggest.
 */
export async function suggestPrompt(context: WorkspaceContext, signal: AbortSignal): Promise<string> {
  const body = await exchange('/suggest', {
    method: 'POST',
    signal,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ context }),
  })
  return typeof body.text === 'string' ? body.text : ''
}

export async function centralSettings(signal: AbortSignal, ops?: readonly FieldOp[], revision?: number): Promise<SettingsSnapshot> {
  const body = await exchange('/settings', ops === undefined ? { method: 'GET', signal } : {
    method: 'POST',
    signal,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ops, revision }),
  })
  if (typeof body.revision !== 'number' || body.value === null || typeof body.value !== 'object' || Array.isArray(body.value)) {
    throw new EnhanceRequestError('bad_response', '优化设置服务返回了无法解析的内容', 200)
  }
  return { status: 'ready', revision: body.revision, value: body.value as Record<string, unknown>, writable: body.writable === true }
}
