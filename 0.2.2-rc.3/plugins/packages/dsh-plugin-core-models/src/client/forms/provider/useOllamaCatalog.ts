import { useCallback, useEffect, useState } from 'react'
import type { ModelDiscoveryOutcome, ModelsOperations } from '../../api/operations.ts'
import type { CatalogDefaults } from '../model/ModelCapacity.tsx'

type Row = Record<string, unknown>
type LocalModel = {
  id: string
  contextWindow: number
  tools: boolean
  thinking: boolean
}
type Listing = { url: string; models?: Map<string, LocalModel>; error?: string }

function root(address: string) {
  return address.trim().replace(/\/+$/, '').replace(/\/(v1|api)$/, '')
}

function endpoint(address: string) {
  try {
    const url = new URL(address)
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash) {
      return root(url.href) + '/v1'
    }
  } catch { /* Let the address field report the invalid value. */ }
  return ''
}

function configure(model: LocalModel, edits?: Row): Row {
  return {
    ...edits, id: model.id, contextWindow: edits?.contextWindow ?? model.contextWindow,
    tools: model.tools, thinking: model.thinking,
    reasoningEfforts: model.thinking ? { off: null, medium: 'medium' } : false,
  }
}

/** Discovery only populates the existing provider editor. Switching away
 * without editing must not register every installed model in the shared list. */
export function useOllamaCatalog(
  provider: string | undefined, active: boolean, initialURL: string, draft: Row,
  operations: ModelsOperations, notify: (message?: string) => void,
) {
  const [address, setAddress] = useState(() => root(initialURL))
  const [listing, setListing] = useState<Listing>()
  const [refresh, setRefresh] = useState(0)
  const url = provider ? endpoint(address) : ''
  const retry = useCallback(() => setRefresh(n => n + 1), [])
  const zh = document.documentElement.lang.startsWith('zh')
  const unavailable = zh ? '无法连接 Ollama 服务。' : 'Cannot connect to Ollama.'
  const empty = zh ? '未找到对话模型。' : 'No chat models found.'
  const accept = useCallback((items: Extract<ModelDiscoveryOutcome, { kind: 'found' }>['models']) => {
    const models = new Map<string, LocalModel>()
    for (const item of items) {
      if (!('kind' in item) || item.kind !== 'chat') continue
      models.set(item.id, {
        id: item.id, contextWindow: item.contextWindow ?? 4096,
        tools: 'tools' in item && item.tools === true,
        thinking: 'thinking' in item && item.thinking === true,
      })
    }
    setListing({ url, models })
    notify(models.size ? undefined : empty)
    return [...models.keys()]
  }, [url, notify, empty])
  useEffect(() => {
    if (!provider || !active || !url) return
    let current = true
    const failed = () => {
      if (!current) return
      setListing({ url, error: unavailable })
      notify(unavailable)
    }
    const timer = setTimeout(() => {
      void operations.discoverModels('llm-pi-ai', { provider, baseURL: url }, true).then(result => {
        if (!current) return
        if (result.kind === 'refused') return failed()
        accept(result.models)
      }, failed)
    }, address === root(initialURL) ? 0 : 350)
    return () => { current = false; clearTimeout(timer) }
  }, [provider, active, url, refresh, accept, operations, notify, empty, unavailable, initialURL, address])

  if (!provider) return undefined
  const result = listing?.url === url ? listing : undefined
  const found = result?.models
  const original = typeof draft.baseURL === 'string' ? draft.baseURL : initialURL
  const rows = endpoint(original) === url && Array.isArray(draft.models) ? draft.models as Row[] : undefined
  const defaults: CatalogDefaults = { byId: found ?? new Map(), fallback: {} }
  const inherited = Array.from(found?.values() ?? [], item => configure(item))
  const models = rows ?? inherited
  const invalid = !url ? (zh ? '请输入有效的 API 地址。' : 'Enter a valid API URL.')
    : result?.error ?? (!found ? (zh ? '正在读取模型目录。' : 'Reading the model catalog.')
      : !found.size ? empty
      : models.some(model => !found.has(String(model.id))) ? (zh ? '请选择已安装的对话模型。' : 'Select an installed chat model.') : undefined)
  return {
    address, setAddress, url, models, defaults, inherited, invalid, retry, accept,
    changed: endpoint(initialURL) !== url, loading: !!url && !result && !rows,
    keyHint: zh ? '本地服务无需密钥' : 'No key needed for local Ollama',
    profile(): Row {
      if (invalid || !found) throw new Error(invalid ?? unavailable)
      return {
        ...draft, displayName: 'Ollama', api: 'openai-completions', baseURL: url,
        models: models.map(row => configure(found.get(String(row.id))!, row)),
      }
    },
  }
}
