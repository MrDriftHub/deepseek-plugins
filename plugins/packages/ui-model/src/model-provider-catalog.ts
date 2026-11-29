import { builtinProviders, getBuiltinModels, getBuiltinProviders } from '@earendil-works/pi-ai/providers/all'
import { CUSTOM_MODEL_PROTOCOLS } from './identity.js'
import { failure } from './types.js'

export function endpoint(input: string): string {
  let url: URL
  try { url = new URL(input) } catch { throw failure('MODEL_URL_INVALID') }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw failure('MODEL_URL_INVALID')
  }
  return url.href.replace(/\/+$/, '')
}

export function setupProviderProtocol(provider: string): string | undefined {
  const catalog = getBuiltinProviders().find(entry => entry === provider)
  if (catalog === undefined) return undefined
  const apis = getBuiltinModels(catalog).map(model => String(model.api))
  if (apis.some(api => !CUSTOM_MODEL_PROTOCOLS.some(protocol => protocol === api))) return undefined
  return apis[0]
}

export function setupProviderBaseURL(provider: string): string | undefined {
  return builtinProviders().find(entry => entry.id === provider)?.baseUrl
}
