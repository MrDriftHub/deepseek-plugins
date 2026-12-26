import { SettingsApiError } from './operation.js'
import type { CatalogGroup } from '../../contracts/catalog.js'

export interface SettingsData {
  revision: string
  values: Record<string, unknown>
}

const apiRoot = '/system/api/models/v1'
const messages: Readonly<Record<string, string>> = {
  MODEL_CONFIGURATION_CHANGED: '模型配置已更新，请刷新模型列表后再试。',
  MODEL_NOT_LISTED: '该模型已不在列表中。',
  MODEL_CREDENTIAL_REENTER_REQUIRED: '服务地址已修改，请重新输入该供应商的 API 密钥。',
  MODEL_ROUTE_KEY_CONFLICT: '两个 DeepSeek 供应商不能共用新密钥，请刷新页面后分别配置。',
  MODEL_KEY_REQUIRED: '请填写所选供应商的 API 密钥。',
  MODEL_KEY_INVALID: 'API 密钥格式不正确。',
  OLLAMA_CHAT_REQUIRED: '请选择支持对话的 Ollama 模型。',
  OLLAMA_TOOLS_UNSUPPORTED: '所选模型不支持工具调用。',
  OLLAMA_THINKING_UNSUPPORTED: '所选模型不支持思考。',
  OLLAMA_UNAVAILABLE: '无法连接 Ollama 服务。',
  OLLAMA_CONTEXT_INVALID: '请检查模型的上下文窗口和最大输出。',
  MODEL_URL_INVALID: 'API 地址格式不正确。',
  MODEL_TRANSPORT_UNSUPPORTED: '当前配置使用了模型代理尚未支持的协议。',
  MODEL_DISCOVERY_UNSUPPORTED: '此供应商不支持读取模型列表，请手动输入模型 ID。',
  MODEL_LISTING_INVALID: '无法读取有效的模型列表，请检查 API 地址与密钥。',
  MODEL_GENERATION_FAILED: '模型验证未返回可用结果，请检查模型 ID 和服务状态。',
  MODEL_OPERATION_FAILED: '无法连接模型服务，请检查 API 地址、密钥与模型。',
  MODEL_SETTINGS_UNAVAILABLE: '模型配置服务暂不可用',
}

export async function api<T>(path: string, data?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(apiRoot + path, { credentials: 'same-origin', redirect: 'error', cache: 'no-store', signal, ...(data === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) }) })
  const result = await response.json().catch(() => { throw new SettingsApiError(response.status, 'CONFIGURATION_RESPONSE_INVALID') })
  if (!response.ok) throw new SettingsApiError(response.status, result.error?.code || 'CONFIGURATION_FAILED')
  return result
}
export function settingsData(data: SettingsData): SettingsData {
  if (!data || typeof data.revision !== 'string' || !data.values || typeof data.values !== 'object' || Array.isArray(data.values)) {
    throw new Error('CONFIGURATION_RESPONSE_INVALID')
  }
  return data
}
export function message(error: unknown, fallback: string): string {
  const code = error instanceof Error ? error.message : ''
  return Object.hasOwn(messages, code) ? messages[code]! : /[\u3400-\u9fff]/.test(code) ? code : fallback
}

export async function loadModels(data: SettingsData, signal: AbortSignal) {
  const { value } = await api<{ value: { groups: CatalogGroup[] } }>('/action',
    { action: 'listModels', revision: data.revision, input: {} }, signal)
  return value.groups
}

export function denied(error: unknown) {
  return error instanceof SettingsApiError && [401, 403].includes(error.status)
}
