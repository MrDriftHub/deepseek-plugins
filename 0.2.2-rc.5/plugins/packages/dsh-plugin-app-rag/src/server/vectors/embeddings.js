import { tracked } from '../transport/audit.js'
import { createHash } from 'node:crypto'
import { requireValue, RagError } from '../contracts/state.js'

export function embeddingProfile({ provider, address, model, dimension }) {
  return createHash('sha256')
    .update(JSON.stringify(['model-v1', provider, address, model, dimension]))
    .digest('hex')
}

export function indexKey(settings) {
  if (settings.model.profile) return settings.model.profile
  // Before model profiles were persisted, the physical rows used this exact key.
  // Keep it until the model changes, including across storage configuration edits.
  const { provider, address, model, dimension } = settings.model
  const { engine, address: store, metric } = settings.store
  return createHash('sha256')
    .update(JSON.stringify([provider, address, model, dimension, engine, store, metric]))
    .digest('hex')
}
export function validateVectors(vectors, count, dimension = 0) {
  const size = vectors?.[0]?.length
  requireValue(
    Array.isArray(vectors) &&
      vectors.length === count &&
      Number.isInteger(size) &&
      size > 0 &&
      (!dimension || size === dimension) &&
      vectors.every(
        (v) =>
          Array.isArray(v) &&
          v.length === size &&
          v.every((n) => Number.isFinite(n) && Number.isFinite(Math.fround(n))) &&
          v.some((n) => n !== 0),
      ),
    422,
    '模型返回的向量数量、数值或维度不正确',
  )
  return vectors
}
export async function embed(config, key, texts, signal, query = false, context) {
  const { provider, model, dimension } = config
  return tracked(context, 'embedding', '向量模型', model, { provider, model, dimension, query, texts },
    () => invoke(config, key, texts, signal, query))
}
async function invoke(config, key, texts, signal, query) {
  requireValue(config.address && config.model, 409, '请管理员先配置向量模型')
  const active = AbortSignal.any([signal, AbortSignal.timeout(45_000)])
  const transport = (input, init = {}) =>
    fetch(input, {
      ...init,
      redirect: 'error',
      signal: init.signal ? AbortSignal.any([active, init.signal]) : active,
    })
  let client
  if (config.provider === 'ollama') {
    const { OllamaEmbeddings } = await import('@langchain/ollama')
    client = new OllamaEmbeddings({
      model: config.model,
      baseUrl: config.address,
      maxRetries: 0,
      headers: key ? { Authorization: 'Bearer ' + key } : {},
      fetch: transport,
    })
  } else {
    // The JS SDK has no check_embedding_ctx_length option. Pass strings, never token IDs.
    requireValue(texts.every(text => typeof text === 'string'), 400, 'OpenAI 向量模型需要文本输入')
    const { OpenAIEmbeddings } = await import('@langchain/openai')
    client = new OpenAIEmbeddings({
      model: config.model,
      apiKey: key || 'local',
      maxRetries: 0,
      stripNewLines: false,
      encodingFormat: 'float',
      configuration: { baseURL: config.address, fetch: transport },
    })
  }
  try {
    const values = query ? [await client.embedQuery(texts[0])] : await client.embedDocuments(texts)
    return validateVectors(values, texts.length, config.dimension)
  } catch (e) {
    if (e instanceof RagError) throw e
    throw new RagError(502, '向量模型请求失败，请检查地址、模型和凭据')
  }
}
