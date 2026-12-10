import { credentialKey } from '@deepseek-ai/dsh-credentials'
import {
  choice,
  chunkingSchema,
  defaultChunking,
  defaultRerank,
  newId,
  requireValue,
  string,
} from './state.js'
import { embed } from './embeddings.js'
import { rerank } from './rerank.js'
import { withVectors } from './vectors.js'

function integer(value, min, max, label) {
  requireValue(Number.isInteger(value) && value >= min && value <= max, 400, '请检查' + label)
  return value
}
function address(raw, protocols) {
  let url
  try {
    url = new URL(string(raw, 1600, '连接地址'))
  } catch {
    requireValue(false, 400, '连接地址格式不正确')
  }
  requireValue(
    protocols.includes(url.protocol) && url.hostname && !url.password && !url.search && !url.hash,
    400,
    '地址不应包含密码、查询参数或片段',
  )
  if (url.protocol.startsWith('http')) requireValue(!url.username, 400, '模型地址不应包含账号')
  return url.href.replace(/\/$/, '')
}
function draft(tab, input, engines, old) {
  requireValue(input && typeof input === 'object', 400, '配置无效')
  if (tab === 'model')
    return {
      provider: choice(input.provider, ['openai', 'ollama'], '供应商'),
      address: address(input.address, ['https:', 'http:']),
      model: string(input.model, 200, '模型名称'),
      dimension: 0,
      secret: '',
    }
  if (tab === 'rerank') {
    requireValue(typeof input.model === 'string', 400, '请检查重排模型')
    const model = input.model.trim()
    return {
      provider: choice(input.provider, ['custom', 'jina', 'cohere'], '重排供应商'),
      model: model ? string(model, 200, '重排模型') : '',
      address: input.address || model ? address(input.address, ['http:', 'https:']) : '',
      secret: '',
    }
  }
  if (tab === 'store') {
    const engine = choice(input.engine, Object.keys(engines), '存储引擎')
    const adapter = engines[engine]
    return {
      engine,
      address: input.address ? address(input.address, adapter.protocols) : '',
      index: choice(input.index, Object.keys(adapter.indexes), '索引类型'),
      metric: choice(input.metric, Object.keys(adapter.metrics), '距离度量'),
      secret: '',
    }
  }
  if (tab === 'chunking') {
    const result = chunkingSchema.safeParse(input)
    requireValue(
      result.success,
      400,
      result.error?.issues[0]?.code === 'custom' ? '重叠长度须小于最大分块长度' : '请检查分块策略和参数',
    )
    return result.data
  }
  choice(tab, ['retrieval'], '配置页')
  const next = {
    mode: choice(input.mode, ['hybrid', 'vector', 'text'], '检索模式'),
    fusion: choice(input.fusion ?? 'rrf', ['rrf', 'weighted-rrf'], '融合算法'),
    vectorWeight: integer(input.vectorWeight ?? old.retrieval.vectorWeight ?? 50, 0, 100, '向量权重'),
    vectorCandidates: integer(input.vectorCandidates, 1, 200, '向量候选数'),
    textCandidates: integer(input.textCandidates, 1, 200, '全文候选数'),
    limit: integer(input.limit, 1, 50, '返回片段数'),
  }
  requireValue(
    (next.mode === 'text' || next.vectorCandidates >= next.limit) &&
      (next.mode === 'vector' || next.textCandidates >= next.limit),
    400,
    '候选数应大于或等于返回片段数',
  )
  return next
}
export function settingsView(settings, engines) {
  const publicPart = ({ secret, ...rest }) => ({ ...rest, hasSecret: !!secret })
  return {
    revision: settings.revision,
    model: publicPart(settings.model),
    store: publicPart(settings.store),
    engines: Object.fromEntries(
      Object.entries(engines).map(([id, { label, indexes, metrics, addressExample }]) => [
        id,
        { label, indexes, metrics, addressExample },
      ]),
    ),
    chunking: settings.chunking || defaultChunking,
    retrieval: { ...settings.retrieval, vectorWeight: settings.retrieval.vectorWeight ?? 50 },
    rerank: publicPart(settings.rerank || defaultRerank),
  }
}
export class RagSettings {
  constructor(repo, credentials, engines) {
    Object.assign(this, { repo, credentials, engines })
  }
  async key(section) {
    if (!section.secret) return ''
    const record = await this.credentials.readRecord(credentialKey('ui-rag', section.secret))
    requireValue(record?.kind === 'api-key' && record.key, 503, '已保存的凭据不可用')
    return record.key
  }
  async update(tab, body, test, signal, check) {
    const old = this.repo.settings.get()
    requireValue(body.revision === old.revision, 409, '设置已更新，请重新打开设置')
    const input = body.input,
      next = draft(tab, input, this.engines, old)
    const previous = old[tab] ?? (tab === 'rerank' ? defaultRerank : undefined)
    const hasConnection = ['model', 'store', 'rerank'].includes(tab)
    requireValue(!test || (hasConnection && (tab !== 'rerank' || next.model)), 400, '请先填写模型和服务地址')
    let key = '',
      reuse = false
    if (hasConnection) {
      requireValue(tab === 'model' || next.address || !input.key, 400, '自定义访问凭据需要指定连接地址')
      reuse =
        input.key === undefined &&
        previous.address === next.address &&
        previous.provider === next.provider &&
        previous.engine === next.engine
      key = reuse ? (tab === 'rerank' && !test ? '' : await this.key(previous)) : (input.key ?? '')
      requireValue(
        typeof key === 'string' && key.length <= 4096 && !/[\r\n\0]/.test(key),
        400,
        '访问凭据格式不正确',
      )
      if (tab === 'model') next.dimension = (await embed(next, key, ['维度检测'], signal, true))[0].length
      else if (tab === 'store') await withVectors(this.engines, next, key, (store) => store.test())
      else if (tab === 'rerank' && test)
        await rerank(next, key, '文件如何命名', ['文件按项目与日期命名。', '值班人员交接班。'], 2, signal)
      if (tab === 'model' || tab === 'store') {
        const store = tab === 'store' ? next : old.store
        this.engines[store.engine].validateDimension?.(
          store,
          tab === 'model' ? next.dimension : old.model.dimension,
        )
      }
    }
    check()
    signal.throwIfAborted()
    if (test) return { dimension: next.dimension }
    if (hasConnection) {
      next.secret = reuse ? previous.secret : key ? 'key-' + newId() : ''
      if (!reuse && key)
        await this.credentials.modifyRecord(credentialKey('ui-rag', next.secret), async () => ({
          kind: 'api-key',
          key,
        }))
    }
    const updated = { ...old, [tab]: next, revision: newId() }
    try {
      check()
      signal.throwIfAborted()
      await this.repo.settings.set(updated)
    } catch (e) {
      if (next.secret && !reuse) await this.credentials.deleteRecord(credentialKey('ui-rag', next.secret))
      throw e
    }
    if (previous?.secret && previous.secret !== next.secret) await this.releaseKey(previous.secret)
    return settingsView(updated, this.engines)
  }
  async releaseKey(secret) {
    if (!secret) return
    const current = this.repo.settings.get()
    if (
      current.model.secret === secret ||
      current.store.secret === secret ||
      current.rerank?.secret === secret
    )
      return
    for (const [, record] of this.repo.vectors.entries()) if (record.store.secret === secret) return
    await this.credentials.deleteRecord(credentialKey('ui-rag', secret))
  }
}
