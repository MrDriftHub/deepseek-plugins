import { tracked } from '../transport/audit.js'
import { RagError, requireValue } from '../contracts/validation.js'

// Preserve existing endpoints and credential references. No request is redirected
// to a different host when an administrator opens or saves an old configuration.
export function savedRerank(config) {
  if (config.provider === 'jina' || config.provider === 'cohere') return { ...config, provider: 'custom' }
  if (config.provider !== 'custom') return config
  if ((!config.address && !config.model) || /^https:\/\/api\.siliconflow\.(cn|com)\/v1\/rerank\/?$/i.test(config.address))
    return { ...config, provider: 'siliconflow' }
  return config
}

export function rerankAddress(provider, address) {
  if (provider === 'ollama') {
    const url = new URL(address)
    requireValue(url.port !== '11434' || !['', '/', '/v1'].includes(url.pathname), 400,
      '11434 是 Ollama 的默认服务端口，请使用已启用重排的接口，如 11435/v1/rerank')
    if (address.endsWith('/v1/rerank')) return address
    return address.replace(/\/v1$/, '') + '/v1/rerank'
  }
  if (provider === 'bailian' && ['', '/', '/api/v1'].includes(new URL(address).pathname))
    return address.replace(/\/api\/v1$/, '') + '/api/v1/services/rerank/text-rerank/text-rerank'
  if (provider === 'siliconflow' && ['', '/', '/v1'].includes(new URL(address).pathname))
    return address.replace(/\/v1$/, '') + '/v1/rerank'
  return address
}

function checkResponse(response, local) {
  if (response.ok) return
  if ([401, 403].includes(response.status)) throw new RagError(502, '重排服务拒绝访问，请检查 API 密钥和模型权限')
  if (local && [404, 405].includes(response.status))
    throw new RagError(502, '未找到重排接口，请确认已用 --rerank 启动 llama-server 并检查端口')
  throw new RagError(502, '重排请求失败（HTTP ' + response.status + '），请检查接口地址和模型')
}

// A single-model llama-server echoes arbitrary request model IDs. Verify its
// loaded alias before sending any candidate text, including after a restart.
async function checkLocalModel(address, model, options) {
  const response = await fetch(address.slice(0, -'rerank'.length) + 'models', options)
  checkResponse(response, true)
  const data = (await response.json())?.data
  const canonical = id => id.replace(/:latest$/, '')
  requireValue(Array.isArray(data) && data.some(item =>
    typeof item?.id === 'string' && canonical(item.id) === canonical(model)
  ), 502, '重排服务加载的模型与设置不符，请核对模型名称和标签')
}

export async function rerank(config, key, query, documents, limit, signal, context) {
  const { provider, model } = config
  return tracked(context, 'rerank', '重排模型', model, { provider, model, query, documents, limit },
    () => invoke(config, key, query, documents, limit, signal))
}
async function invoke(config, key, query, documents, limit, signal) {
  if (!documents.length) return []
  const top = Math.min(documents.length, limit)
  const { provider, model } = config
  const local = provider === 'ollama'
  const address = rerankAddress(provider, config.address)
  const dashscope = provider === 'bailian' && !address.endsWith('/reranks')
  const options = {
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(local ? 45000 : 15000)]),
    headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: 'Bearer ' + key } : {}) },
  }
  try {
    if (local) await checkLocalModel(address, model, options)
    const response = await fetch(address, {
      ...options,
      method: 'POST',
      body: JSON.stringify(dashscope
        ? { model, input: { query, documents }, parameters: { top_n: top, return_documents: false } }
        : { model, query, documents, top_n: top }),
    })
    checkResponse(response, local)
    const data = await response.json()
    const results = dashscope ? data?.output?.results : data?.results
    const seen = new Set()
    requireValue(Array.isArray(results) && results.length === top, 502, '重排服务返回的结果数量无效')
    return results
      .map(({ index, relevance_score: score }) => {
        requireValue(
          Number.isInteger(index) &&
            index >= 0 &&
            index < documents.length &&
            !seen.has(index) &&
            Number.isFinite(score),
          502,
          '重排服务返回的序号或分数无效',
        )
        seen.add(index)
        return { index, score }
      })
      .sort((a, b) => b.score - a.score)
  } catch (e) {
    signal.throwIfAborted()
    if (e instanceof RagError) throw e
    if (options.signal.aborted) throw new RagError(502, '重排服务请求超时')
    if (local) throw new RagError(502, '无法连接重排接口，请确认 llama-server 已启动且地址可达')
    throw new RagError(502, '重排服务暂不可用，请检查连接和响应')
  }
}
