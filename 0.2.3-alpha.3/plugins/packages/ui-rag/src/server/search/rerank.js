import { RagError, requireValue } from '../state.js'

// Cohere v2 and Jina-compatible services accept this common text-only request.
export async function rerank(config, key, query, documents, limit, signal) {
  if (!documents.length) return []
  const top = Math.min(documents.length, limit)
  try {
    const response = await fetch(config.address, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
      headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: 'Bearer ' + key } : {}) },
      body: JSON.stringify({ model: config.model, query, documents, top_n: top }),
    })
    requireValue(response.ok, 502, '重排服务请求失败，请检查地址、模型和凭据')
    const { results } = await response.json()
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
    throw new RagError(502, '重排服务暂不可用，请检查连接和响应')
  }
}
