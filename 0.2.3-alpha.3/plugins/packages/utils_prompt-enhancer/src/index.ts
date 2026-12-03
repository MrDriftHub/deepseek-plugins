/**
 * Prompt Enhancer central service.
 *
 * Registers one same-origin HTTP prefix that the composer's sparkle button and
 * Tab gesture call. After authenticating the request, it uses the supplied
 * composer context and the central model directory to stream a result.
 *
 * Every field is `.volatile()`: the Settings form edits the live entry instead
 * of restarting it, so a saved prompt applies to the next request.
 * @module prompt-enhancer
 */
import type { Context, Volatile } from './types.js'
import Schema from '@deepseek-ai/schemastery'
import { centralRoutes, streamModel } from './central.js'
import type { ModelSelection } from './enhance.js'
import { DEFAULT_SYSTEM_PROMPT, defaultSuggestPrompt, resolveSuggestPrompt, resolveSystemPrompt } from './prompt.js'
import { enhancerRoute, type RouteConfig, type WebRoute } from './routes.js'

export const name = 'utils_prompt-enhancer'
export const inject = ['webServer', 'connection', 'llm']

/** Deployment policy for the enhancer. */
export interface Config {
  /** Auxiliary provider route; empty follows the Session's current model. */
  provider: Volatile<string>
  /** Auxiliary model id; empty follows the Session's current model. */
  model: Volatile<string>
  /** Reasoning level for the auxiliary route; empty keeps the model's own default. */
  reasoningEffort: Volatile<string>
  /** Custom rewrite instruction; empty uses the built-in one. */
  systemPrompt: Volatile<string>
  /** Custom hover-suggestion instruction; empty uses the built-in one. */
  suggestPrompt: Volatile<string>
  /** Offer a few earlier turns so references like "option 2" stay resolvable. */
  includeHistory: Volatile<boolean>
  /** How many earlier user/assistant turns to offer. */
  historyMessages: Volatile<number>
  /** Per-message character ceiling for offered history. */
  historyMessageChars: Volatile<number>
  /** Draft character ceiling. */
  maxInputChars: Volatile<number>
  /** Output token ceiling for one call. */
  maxOutputTokens: Volatile<number>
  /** Sampling temperature; low by default because these are rewriting tasks. */
  temperature: Volatile<number>
  /** Whole-call deadline in milliseconds. */
  timeoutMs: Volatile<number>
  /** Character ceiling for one hover suggestion. */
  maxSuggestChars: Volatile<number>
  /** Whether hovering an empty composer may fill in a suggested message. */
  hoverSuggest: Volatile<boolean>
  /** Hover dwell before the suggestion request, in milliseconds. */
  hoverDelayMs: Volatile<number>
  /** Whether Tab over a nonblank draft starts a rewrite. */
  enhanceOnTab: Volatile<boolean>
}

/** Loader schema. Empty provider/model means "follow the Session". */
export const Config = Schema.object({
  provider: Schema.string().default('').volatile(),
  model: Schema.string().default('').volatile(),
  reasoningEffort: Schema.string().default('').volatile(),
  systemPrompt: Schema.string().default('').volatile(),
  suggestPrompt: Schema.string().default('').volatile(),
  includeHistory: Schema.boolean().default(true).volatile(),
  historyMessages: Schema.number().step(1).min(0).max(20).default(12).volatile(),
  historyMessageChars: Schema.number().step(1).min(100).max(4000).default(1600).volatile(),
  maxInputChars: Schema.number().step(1).min(100).max(100_000).default(12_000).volatile(),
  maxOutputTokens: Schema.number().step(1).min(128).max(8192).default(2048).volatile(),
  temperature: Schema.number().min(0).max(2).default(0.2).volatile(),
  timeoutMs: Schema.number().step(1).min(1000).max(120_000).default(60_000).volatile(),
  maxSuggestChars: Schema.number().step(1).min(20).max(500).default(200).volatile(),
  hoverSuggest: Schema.boolean().default(true).volatile(),
  hoverDelayMs: Schema.number().step(1).min(500).max(30_000).default(2500).volatile(),
  enhanceOnTab: Schema.boolean().default(true).volatile(),
})

/** The Host web server face this plugin uses. */
interface WebServerLike {
  register(route: WebRoute): () => void
}

/** Default-model settings face. */
interface DefaultModelLike {
  currentSelection(): ModelSelection
}

/** Frontend uses this fixed prefix; change it together with `src/client/api.ts`. */
const ROUTE_PREFIX = '/plugins/prompt-enhancer'

function configuredSelection(provider: string, model: string, reasoningEffort: string): ModelSelection | undefined {
  const trimmedProvider = provider.trim()
  const trimmedModel = model.trim()
  if (trimmedProvider === '' || trimmedModel === '') return undefined
  const effort = reasoningEffort.trim()
  return effort === '' ? { provider: trimmedProvider, model: trimmedModel } : { provider: trimmedProvider, model: trimmedModel, reasoningEffort: effort }
}

function defaultSelection(ctx: Context): ModelSelection | undefined {
  const defaults = ctx.get('agentDefaultModel') as DefaultModelLike | undefined
  const current = defaults?.currentSelection()
  return current?.provider && current.model ? current : undefined
}

/**
 * Snapshot the live configuration for one request. Volatile fields are read at
 * call time, so a Settings write needs no restart.
 * @param config - the live entry configuration.
 * @returns the immutable execution policy for one request.
 */
function currentConfig(config: Config): RouteConfig {
  const maxSuggestChars = config.maxSuggestChars.get()
  return {
    maxInputChars: config.maxInputChars.get(),
    maxOutputTokens: config.maxOutputTokens.get(),
    temperature: config.temperature.get(),
    timeoutMs: config.timeoutMs.get(),
    includeHistory: config.includeHistory.get(),
    historyMessages: config.historyMessages.get(),
    historyMessageChars: config.historyMessageChars.get(),
    systemPrompt: resolveSystemPrompt(config.systemPrompt.get()),
    suggestPrompt: resolveSuggestPrompt(config.suggestPrompt.get(), maxSuggestChars),
    defaultSystemPrompt: DEFAULT_SYSTEM_PROMPT,
    defaultSuggestPrompt: defaultSuggestPrompt(maxSuggestChars),
    maxSuggestChars,
    hoverSuggest: config.hoverSuggest.get(),
    hoverDelayMs: config.hoverDelayMs.get(),
    enhanceOnTab: config.enhanceOnTab.get(),
  }
}

/**
 * Register the enhancer route.
 * @param ctx - context exposing the web server, LLM, and Agent services.
 * @param config - model, prompt, history, and limit policy.
 */
export function apply(ctx: Context, config: Config): void {
  const webServer = ctx.get('webServer') as WebServerLike | undefined
  if (webServer === undefined) throw new Error('prompt-enhancer 需要宿主 webServer 服务')
  if ((config.provider.get().trim() === '') !== (config.model.get().trim() === '')) {
    console.warn('[prompt-enhancer] provider 与 model 需同时配置；本次跟随会话模型')
  }

  const lifetime = new AbortController()
  ctx.effect(() => () => lifetime.abort(), 'prompt-enhancer: cancel in-flight calls')
  ctx.effect(() => webServer.register(enhancerRoute({
    prefix: ROUTE_PREFIX,
    signal: lifetime.signal,
    config: () => currentConfig(config),
    stream: request => streamModel(ctx, request),
    central: centralRoutes(ctx,
      () => configuredSelection(config.provider.get(), config.model.get(), config.reasoningEffort.get()),
      () => defaultSelection(ctx),
    ),
  })), 'prompt-enhancer: route')

  const fixed = configuredSelection(config.provider.get(), config.model.get(), config.reasoningEffort.get())
  console.log(
    `[prompt-enhancer] route ${ROUTE_PREFIX}, model ${fixed === undefined ? 'session' : `${fixed.provider}/${fixed.model}`}, `
    + `hover ${config.hoverSuggest.get() ? `${config.hoverDelayMs.get()}ms` : 'off'}, tab ${config.enhanceOnTab.get() ? 'on' : 'off'}`,
  )
}
