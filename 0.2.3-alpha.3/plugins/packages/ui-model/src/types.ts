/** Global, reference-only model settings. Provider fields remain owned by official adapters. */
import Schema from '@deepseek-ai/schemastery'
import { isVolatile } from '@deepseek-ai/cosmokit'
import * as DeepSeek from '@deepseek-ai/dsh-llm-deepseek-api-key'
import { plainOptions as protocolOptions, resolveAdapterOptions as resolveProtocolOptions, resolveListingTiming } from '@deepseek-ai/dsh-llm-deepseek'
import * as PiAi from '@deepseek-ai/dsh-llm-pi-ai'
import { providerModels } from './model-provider-catalog.js'
import { ConfigurationError, credentialReference, object, values, type Values } from './contracts.js'

export const namespaces = ['llm-deepseek', 'llm-pi-ai'] as const
export type ModelNamespace = typeof namespaces[number]
export interface ModelConfiguration { sections: Partial<Record<ModelNamespace, Values>>; credentialRefs: Record<string, string> }
export interface ModelInput { sections: Partial<Record<ModelNamespace, Values>>; secrets: Record<string, string>; removedCredentials: string[] }
export const schemas: Record<ModelNamespace, Schema> = { 'llm-deepseek': DeepSeek.Config, 'llm-pi-ai': PiAi.Config }

export function failure(code = 'MODEL_CONFIGURATION_INVALID'): ConfigurationError { return new ConfigurationError(code) }
export function only(input: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!object(input) || Object.keys(input).some(key => !keys.includes(key))) throw failure()
  return input
}
/** Detach official parsed Config outputs without keeping Volatile containers or undefined values. */
export function plain(input: unknown): unknown {
  if (isVolatile(input)) return plain(input.get())
  if (Array.isArray(input)) return input.map(plain)
  if (object(input)) return Object.fromEntries(Object.entries(input).map(([key, value]) => [key, plain(value)]).filter(([, value]) => value !== undefined))
  return input
}
/** Resolve the public Messages protocol settings and the API-key route's own fields. */
export function deepSeekOptions(section: Values, parsed = DeepSeek.Config(section)) {
  resolveListingTiming({ modelsTimeoutMs: parsed.modelsTimeoutMs.get(), modelsMaxAgeMs: parsed.modelsMaxAgeMs.get() }, 'llm-deepseek-api-key')
  const { baseURL } = resolveProtocolOptions(protocolOptions(parsed))
  return { baseURL, apiKeyEnv: credentialReference(parsed.apiKeyEnv.get()) }
}
export function effective(ns: ModelNamespace, section: Values): Values {
  try {
    const schema = schemas[ns]
    if (Object.keys(section).some(key => !Object.hasOwn(schema.dict ?? {}, key))) throw failure()
    if (ns === 'llm-deepseek') {
      const parsed = DeepSeek.Config(section)
      deepSeekOptions(section, parsed)
      return values(plain(parsed))
    }
    return values(plain(PiAi.Config(section)))
  } catch { throw failure() }
}
/** The exact official schema tree, with runtime wrappers removed for the browser's schema service. */
export function formSchema(ns: ModelNamespace): unknown {
  const original: Schema = schemas[ns]
  const schema = new Schema(original.toJSON())
  const walk = (node: Schema): void => {
    delete node.meta.volatile
    for (const child of Object.values(node.dict ?? {})) walk(child)
    for (const child of node.list ?? []) walk(child)
    if (node.inner) walk(node.inner)
    if (node.sKey) walk(node.sKey)
  }
  walk(schema)
  return JSON.parse(JSON.stringify(schema.toJSON()))
}
function checkEndpoint(input: unknown): void {
  if (input === undefined) return
  if (typeof input !== 'string') throw failure()
  let url: URL
  try { url = new URL(input) } catch { throw failure('MODEL_URL_INVALID') }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw failure('MODEL_URL_INVALID')
}
function checkHeaders(input: unknown): void {
  if (input === undefined) return
  if (!object(input) || Object.keys(input).some(key => /^(authorization|proxy-authorization|x-api-key|api-key|cookie|set-cookie)$/i.test(key))) throw failure('MODEL_SECRET_HEADER_FORBIDDEN')
}
export function parseSections(input: unknown): ModelConfiguration['sections'] {
  const raw = only(input, namespaces), result: ModelConfiguration['sections'] = {}
  for (const ns of namespaces) {
    if (!Object.hasOwn(raw, ns)) continue
    const section = values(raw[ns]); effective(ns, section)
    if (ns === 'llm-deepseek') checkEndpoint(section.baseURL)
    else {
      if (section.providers !== undefined && !object(section.providers)) throw failure()
      for (const profile of Object.values(section.providers ?? {})) {
        if (!object(profile)) throw failure()
        checkEndpoint(profile.baseURL); checkHeaders(profile.headers)
      }
      // Removing the last provider also removes the pi-ai namespace.
      if (object(section.providers) && Object.keys(section.providers).length === 0) continue
    }
    result[ns] = section
  }
  if (JSON.stringify(result).length > 2 * 1024 * 1024) throw failure('MODEL_CONFIGURATION_TOO_LARGE')
  return result
}
/** All symbolic key names read by the selected official Config, including its defaults. */
export function symbolicReferences(sections: ModelConfiguration['sections']): string[] {
  const refs = new Set<string>()
  if (sections['llm-deepseek']) refs.add(credentialReference(effective('llm-deepseek', sections['llm-deepseek']).apiKeyEnv))
  const pi = sections['llm-pi-ai']
  if (pi) for (const profile of Object.values(effective('llm-pi-ai', pi).providers ?? {})) {
    if (!object(profile)) throw failure()
    if (profile.apiKeyEnv !== undefined) refs.add(credentialReference(profile.apiKeyEnv))
  }
  return [...refs]
}
export function parseConfiguration(input: unknown): ModelConfiguration {
  const raw = only(input, ['sections', 'credentialRefs']), sections = parseSections(raw.sections), references = only(raw.credentialRefs, Object.keys(object(raw.credentialRefs) ? raw.credentialRefs : {}))
  const used = new Set(symbolicReferences(sections)), credentialRefs: Record<string, string> = {}
  for (const [symbolic, ref] of Object.entries(references)) {
    credentialReference(symbolic)
    if (!used.has(symbolic)) throw failure('MODEL_CREDENTIAL_UNUSED')
    credentialRefs[symbolic] = credentialReference(ref)
  }
  return { sections, credentialRefs }
}
export function parseInput(input: unknown): ModelInput {
  const raw = only(input, ['sections', 'secrets', 'removedCredentials']), sections = parseSections(raw.sections ?? {}), secrets: Record<string, string> = {}
  if (raw.secrets !== undefined) {
    if (!object(raw.secrets)) throw failure()
    for (const [symbolic, value] of Object.entries(raw.secrets)) {
      credentialReference(symbolic)
      if (typeof value !== 'string' || !value || value.length > 65536 || /[\r\n\0]/.test(value)) throw failure('MODEL_KEY_INVALID')
      secrets[symbolic] = value
    }
  }
  const removed = raw.removedCredentials ?? []
  if (!Array.isArray(removed) || removed.length > 256) throw failure()
  const removedCredentials = removed.map(credentialReference)
  if (removedCredentials.some(ref => Object.hasOwn(secrets, ref))) throw failure('MODEL_CREDENTIAL_CONFLICT')
  return { sections, secrets, removedCredentials }
}
/** Resolve adapter defaults and symbolic credential references without exposing secret values. */
export function materializedSections(configuration: ModelConfiguration, override?: string): ModelConfiguration['sections'] {
  const result = structuredClone(configuration.sections)
  if (result['llm-deepseek']) {
    const { baseURL } = result['llm-deepseek']
    // The public root is shorthand for the official Messages endpoint.
    if (typeof baseURL === 'string' && new URL(baseURL).href === 'https://api.deepseek.com/') {
      delete result['llm-deepseek'].baseURL
    }
    const ref = String(effective('llm-deepseek', result['llm-deepseek']).apiKeyEnv)
    result['llm-deepseek'].apiKeyEnv = override ?? configuration.credentialRefs[ref] ?? ref
  }
  if (result['llm-pi-ai'] && object(result['llm-pi-ai'].providers)) for (const [provider, profile] of Object.entries(result['llm-pi-ai'].providers)) {
    if (!object(profile)) continue
    if (typeof profile.apiKeyEnv === 'string') profile.apiKeyEnv = override ?? configuration.credentialRefs[profile.apiKeyEnv] ?? profile.apiKeyEnv
    const protocols = new Set(providerModels(provider).map(model => model.api))
    const api = profile.api ?? (protocols.size === 1 ? [...protocols][0] : undefined)
    if (api === 'anthropic-messages' && typeof profile.baseURL === 'string') {
      // Model discovery accepts a versioned URL. The Messages SDK appends /v1 itself.
      const base = new URL(profile.baseURL)
      const pathname = base.pathname.replace(/\/v1\/*$/u, '')
      if (pathname !== base.pathname) {
        base.pathname = pathname
        profile.baseURL = base.href.replace(/\/$/u, '')
      }
    }
  }
  return result
}

/** Prevent an existing secret from following edited configuration to an unapproved destination. */
export function validateNativeCredentialOrigins(next: ModelConfiguration, previous: ModelConfiguration): void {
  const destinations = (configuration: ModelConfiguration): Map<string, Set<string>> => {
    const result = new Map<string, Set<string>>()
    const add = (symbolic: unknown, base: unknown, provider: string) => {
      if (typeof symbolic !== 'string' || !Object.hasOwn(configuration.credentialRefs, symbolic)) return
      const ref = configuration.credentialRefs[symbolic]!
      const target = typeof base === 'string' ? new URL(base).origin : 'builtin:' + provider
      const known = result.get(ref) ?? new Set<string>()
      known.add(target)
      result.set(ref, known)
    }
    const deepSeek = configuration.sections['llm-deepseek']
    if (deepSeek) {
      const options = effective('llm-deepseek', deepSeek)
      add(options.apiKeyEnv, options.baseURL, 'deepseek-official')
    }
    const pi = configuration.sections['llm-pi-ai']
    if (pi && object(pi.providers)) for (const [name, profile] of Object.entries(pi.providers)) {
      if (object(profile)) add(profile.apiKeyEnv, profile.baseURL, name)
    }
    return result
  }
  const prior = destinations(previous)
  for (const [ref, proposed] of destinations(next)) {
    const allowed = prior.get(ref)
    if (allowed && [...proposed].some(origin => !allowed.has(origin))) throw failure('MODEL_CREDENTIAL_REENTER_REQUIRED')
  }
}
