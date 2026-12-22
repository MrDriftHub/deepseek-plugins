import { builtinProviders, getBuiltinModels, getBuiltinProviders } from '@earendil-works/pi-ai/providers/all'
import { CUSTOM_MODEL_PROTOCOLS } from '../../contracts/identity.js'
import { ConfigurationError } from '../../contracts/configuration.js'

export function endpoint(input: string): string {
  let url: URL
  try { url = new URL(input) } catch { throw new ConfigurationError('MODEL_URL_INVALID') }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new ConfigurationError('MODEL_URL_INVALID')
  }
  return url.href.replace(/\/+$/, '')
}

export function providerModels(provider: string) {
  const catalog = getBuiltinProviders().find(entry => entry === provider)
  return catalog === undefined ? [] : getBuiltinModels(catalog)
}

export function setupProviderProtocol(provider: string): string | undefined {
  const apis = providerModels(provider).map(model => String(model.api))
  if (apis.some(api => !CUSTOM_MODEL_PROTOCOLS.some(protocol => protocol === api))) return undefined
  return CUSTOM_MODEL_PROTOCOLS.find(protocol => apis.includes(protocol))
}

export function setupProviderBaseURL(provider: string, api = setupProviderProtocol(provider)): string | undefined {
  const providerBase = builtinProviders().find(entry => entry.id === provider)?.baseUrl
  const models = providerModels(provider).filter(model => model.api === api)
  return models.some(model => model.baseUrl === providerBase) ? providerBase : models[0]?.baseUrl ?? providerBase
}
