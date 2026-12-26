import { exchange } from './request'
import type { WorkspaceContext } from '../composer/context'

/** Input behavior on mount and after saving optimization settings. */
export interface EnhancerConfig {
  readonly historyMessages: number
  readonly historyMessageChars: number
  readonly hoverSuggest: boolean
  readonly hoverDelayMs: number
  readonly enhanceOnTab: boolean
  readonly maxInputChars: number
  readonly maxSuggestChars: number
  readonly timeoutMs: number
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
