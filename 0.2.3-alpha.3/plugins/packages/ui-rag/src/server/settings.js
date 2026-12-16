import { credentialKey } from '@deepseek-ai/dsh-credentials'
import { cleaningDraft, defaultCleaning } from './documents/cleaning.js'
import {
  choice,
  chunkingSchema,
  defaultChunking,
  defaultRerank,
  embeddingModelSchema,
  newId,
  promptSchema,
  requireValue,
  retireModelKey,
  rerankProviders,
  string,
} from './state.js'
import { databaseDraft, databaseView, verifyDeployedDatabase } from './storage/business-database.js'
import { embed, embeddingProfile, indexKey } from './vectors/embeddings.js'
import { rerank, rerankAddress, savedRerank } from './search/rerank.js'
import { ledgerStore, sameVectorDestination, withVectors } from './vectors/access.js'
import { newSwitch, switchTargets } from './vectors/model-switch.js'

function integer(value, min, max, label) {
  requireValue(Number.isInteger(value) && value >= min && value <= max, 400, '请检查' + label)
  return value
}
function requireGlobalConfirmation(body) {
  requireValue(body.confirmGlobal === true, 428, '请确认此操作会影响所有用户的公共和私有知识库')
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
  if (tab === 'database') return databaseDraft(input)
  if (tab === 'model') {
    const result = embeddingModelSchema.safeParse({
      provider: choice(input.provider, ['openai', 'ollama'], '供应商'),
      check_embedding_ctx_length: input.check_embedding_ctx_length,
      address: address(input.address, ['https:', 'http:']),
      model: string(input.model, 200, '模型名称'),
      dimension: 0,
      secret: '',
    })
    requireValue(result.success, 400, 'OpenAI 向量模型仅支持原文输入，请关闭本地 Token 长度检查')
    return result.data
  }
  if (tab === 'rerank') {
    requireValue(typeof input.model === 'string', 400, '请检查重排模型')
    const model = input.model.trim()
    const provider = choice(input.provider, rerankProviders, '重排供应商')
    return {
      provider,
      model: model ? string(model, 200, '重排模型') : '',
      address: input.address || model ? rerankAddress(provider, address(input.address, ['http:', 'https:'])) : '',
      secret: '',
    }
  }
  if (tab === 'store') {
    const engine = choice(input.engine, Object.keys(engines), '存储引擎')
    const adapter = engines[engine]
    const schema = (input.schema ?? (old.store.engine === engine ? old.store.schema : undefined)) ||
      process.env.DSH_RAG_VECTOR_SCHEMA?.trim()
    return {
      engine,
      address: input.address ? address(input.address, adapter.protocols) : '',
      ...(engine === 'pgvector' && schema ? { schema: string(schema, 63, '向量存储 schema') } : {}),
      index: choice(input.index, Object.keys(adapter.indexes), '索引类型'),
      metric: choice(input.metric, Object.keys(adapter.metrics), '距离度量'),
      secret: '',
    }
  }
  if (tab === 'cleaning') return cleaningDraft(input)
  if (tab === 'chunking') {
    const result = chunkingSchema.safeParse(input)
    requireValue(
      result.success,
      400,
      result.error?.issues[0]?.code === 'custom' ? result.error.issues[0].message : '请检查分块策略和参数',
    )
    return result.data
  }
  if (tab === 'prompt') {
    const result = promptSchema.safeParse(input)
    requireValue(result.success, 400, '请输入有效的提示词，最多 4000 个字符')
    return result.data
  }
  choice(tab, ['retrieval'], '配置页')
  const next = {
    mode: choice(input.mode, ['hybrid', 'vector', 'text'], '检索模式'),
    fusion: choice(input.fusion ?? 'rrf', ['rrf', 'weighted-rrf'], '融合算法'),
    vectorWeight: integer(input.vectorWeight ?? old.retrieval.vectorWeight ?? 50, 0, 100, '向量权重'),
    vectorCandidates: integer(input.vectorCandidates, 1, 200, '向量候选数'),
    textCandidates: integer(input.textCandidates, 1, 200, '全文候选数'),
    readMaxCharacters: integer(input.readMaxCharacters ?? old.retrieval.readMaxCharacters ?? 6000, 1, 100000, '单次读取字符上限（1–100000）'),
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
export function settingsView(settings, engines, deployedDatabase) {
  const publicPart = ({ secret, profile, destination, id, ...rest }) => ({ ...rest, hasSecret: !!secret })
  const { modelSwitch: job } = settings
  return {
    revision: settings.revision,
    ...databaseView(settings.database, deployedDatabase),
    prompt: { text: settings.prompt?.text ?? '' },
    model: publicPart(settings.model),
    ...(job && { modelSwitch: {
      id: job.id, status: job.status, model: publicPart(job.model),
      total: job.total, completed: job.completed, failed: job.failed,
      ...(job.message && { message: job.message }),
    } }),
    store: publicPart(settings.store),
    engines: Object.fromEntries(
      Object.entries(engines).map(([id, { label, indexes, metrics, addressExample, indexHint }]) => [
        id,
        { label, indexes, metrics, addressExample, indexHint },
      ]),
    ),
    cleaning: settings.cleaning ?? defaultCleaning,
    chunking: settings.chunking || defaultChunking,
    retrieval: { readMaxCharacters: 6000, ...settings.retrieval, vectorWeight: settings.retrieval.vectorWeight ?? 50 },
    rerank: publicPart(savedRerank(settings.rerank || defaultRerank)),
  }
}
export class RagSettings {
  constructor(repo, credentials, engines, finalizingLibraries = new Set()) {
    Object.assign(this, { repo, credentials, engines, finalizingLibraries })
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
    if (tab === 'model' && body.action !== undefined) {
      requireValue(!test && !old.publishingModel, 409, '当前无法操作模型切换')
      return this.controlModel(old, body, check, signal)
    }
    if (!test && ['database', 'store', 'model'].includes(tab))
      requireValue(!old.modelSwitch && !old.publishingModel, 409, '请先完成或取消向量模型切换')
    if (tab === 'database' && !old.database && await verifyDeployedDatabase(this.repo, body.input)) {
      check()
      signal.throwIfAborted()
      return test ? {} : settingsView(old, this.engines, this.repo.deployedDatabase)
    }
    const input = body.input,
      next = draft(tab, input, this.engines, old)
    const previous = tab === 'rerank' ? savedRerank(old.rerank || defaultRerank) : old[tab]
    const hasConnection = ['database', 'model', 'store', 'rerank'].includes(tab)
    requireValue(!test || (hasConnection && (tab !== 'rerank' || next.model)), 400, '请先填写模型和服务地址')
    let cutover = [],
      key = '',
      reuse = false
    if (hasConnection) {
      requireValue(tab === 'model' || next.address || !input.key, 400, '自定义访问凭据需要指定连接地址')
      reuse =
        (input.key === undefined || (tab === 'database' || tab === 'rerank') && input.key === '') &&
        !!previous && previous.ssl === next.ssl &&
        previous.address === next.address &&
        previous.provider === next.provider &&
        previous.engine === next.engine
      key = reuse ? (tab === 'rerank' && !test ? '' : await this.key(previous)) : (input.key ?? '')
      requireValue(
        typeof key === 'string' && key.length <= 4096 && !/[\r\n\0]/.test(key),
        400,
        '访问凭据格式不正确',
      )
      if (tab === 'database' && test) {
        await this.repo.stageDatabase(next, key, true)
      } else if (tab === 'model') {
        // A new endpoint must not receive even a probe on an unconfirmed save.
        // A provider can also change its output dimension under the same name.
        const globalChange = !test && (old.model.dimension || switchTargets(this.repo).length)
        if (globalChange && (next.provider !== previous.provider ||
          next.address !== previous.address || next.model !== previous.model)) requireGlobalConfirmation(body)
        next.dimension = (await embed(next, key, ['维度检测'], signal, true))[0].length
        if (globalChange && next.dimension !== previous.dimension) requireGlobalConfirmation(body)
        const profile = embeddingProfile(next)
        next.profile = profile === embeddingProfile(old.model) ? indexKey(old) : profile
      } else if (tab === 'store') {
        if (old.model.dimension) this.engines[next.engine].validateDimension?.(next, old.model.dimension)
        const moving = !test && !sameVectorDestination(old.store, next)
        await withVectors(this.engines, next, key, async (store) => {
          await store.test()
          if (moving) cutover = await this.checkCutover(old, store)
        })
      } else if (tab === 'rerank' && next.model) {
        if (next.provider === 'siliconflow' || next.provider === 'bailian')
          requireValue(key.trim() || (reuse && previous.secret), 400, '请填写对应供应商的 API 密钥')
        if (test) await rerank(next, key, '文件如何命名', ['文件按项目与日期命名。', '值班人员交接班。'], 2, signal)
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
    let updated = { ...old, [tab]: next, revision: newId() }
    if (tab === 'model' && old.model.dimension && next.profile !== indexKey(old)) {
      const total = switchTargets(this.repo).length
      if (total) {
        updated.model = old.model
        updated.modelSwitch = newSwitch(next, total)
      }
    }
    if (tab === 'model') updated = retireModelKey(updated, old.model.secret)
    if (tab === 'store') {
      updated.store = ledgerStore(next)
      // Capture a legacy physical profile before changing any fields in its old hash.
      if (!old.model.profile) updated.model = { ...old.model, profile: indexKey(old) }
    }
    let staged
    try {
      check()
      signal.throwIfAborted()
      if (tab === 'database') {
        staged = await this.repo.stageDatabase(next, key)
        check()
        signal.throwIfAborted()
      }
      if (cutover.length) {
        await this.trackLocations(old, updated.store, cutover)
        check()
        signal.throwIfAborted()
      }
      await this.repo.settings.set(updated)
    } catch (e) {
      await staged?.discard()
      if (next.secret && !reuse) await this.releaseKey(next.secret)
      throw e
    }
    await staged?.commit()
    if (tab !== 'model' && previous?.secret && previous.secret !== next.secret) await this.releaseKey(previous.secret)
    return settingsView(updated, this.engines, this.repo.deployedDatabase)
  }
  async controlModel(old, body, check, signal) {
    const { action, jobId } = body
    const job = old.modelSwitch
    requireValue(action === 'retry' || action === 'cancel', 400, '无效的切换操作')
    requireValue(job && job.id === jobId, 409, '切换任务已变更')
    const updated = { ...old, revision: newId() }
    if (action === 'retry') {
      requireValue(job.status === 'failed', 409, '当前任务无需重试')
      updated.modelSwitch = { ...job, status: 'building', message: undefined, failed: 0 }
    } else {
      delete updated.modelSwitch
    }
    check()
    signal.throwIfAborted()
    await this.repo.settings.set(action === 'cancel' ? retireModelKey(updated, job.model.secret) : updated)
    return settingsView(updated, this.engines, this.repo.deployedDatabase)
  }
  async trackLocations(old, target, active) {
    const key = indexKey(old)
    // A later retry may overwrite the ordinary generation/profile entry. Retain
    // explicit locations for both copies so removing a document reaches both stores.
    for (const store of [ledgerStore(old.store), target]) {
      const location = store.destination || JSON.stringify([store.engine, store.address])
      for (const { id, libraryId, generation } of active) {
        await this.repo.vectors.put(generation + '-' + key + '-' + location, {
          docId: id, libraryId, generation, key, dimension: old.model.dimension, store,
        })
      }
    }
  }
  async checkCutover(old, target) {
    const key = indexKey(old)
    const active = [], deleting = []
    for (const [, doc] of this.repo.docs.entries()) {
      if (this.finalizingLibraries.has(doc.libraryId)) continue
      if (this.repo.libraries?.get(doc.libraryId)?.deleting) {
        // A copy made before cutover can include this now-fenced library. Keep its target
        // on the deletion ledger even if part of that generation has already been removed.
        for (const generation of new Set([doc.generation || doc.id, doc.rebuild?.generation].filter(Boolean)))
          deleting.push({ id: doc.id, libraryId: doc.libraryId, generation })
        continue
      }
      if (doc.retiredAt !== undefined || ['deleting', 'archived'].includes(doc.status)) continue
      requireValue(doc.status !== 'indexing', 409, '请在正在索引的文档完成后切换向量存储')
      if (doc.indexKey !== key) continue
      const generation = doc.generation || doc.id
      const count = this.repo.chunks.count
        ? await this.repo.chunks.count(generation)
        : this.repo.chunks.get(generation)?.filter(chunk => chunk.role !== 'parent').length
      requireValue(Number.isSafeInteger(count) && count > 0, 409, '当前索引缺少分块，请先检查文档')
      active.push({ id: doc.id, libraryId: doc.libraryId, generation, count })
    }
    if (active.length) {
      requireValue(typeof target.verifyGenerations === 'function', 409, '目标向量存储不支持迁移完整性检查')
      await target.verifyGenerations(old.namespace, key, old.model.dimension, active)
    }
    return old.model.dimension ? [...active, ...deleting] : active
  }
  async releaseKey(secret) {
    if (!secret) return
    const current = this.repo.settings.get()
    if (
      current.database?.secret === secret ||
      current.model.secret === secret ||
      current.modelSwitch?.model.secret === secret ||
      current.store.secret === secret ||
      current.rerank?.secret === secret
    )
      return
    for (const [, record] of this.repo.vectors.entries()) if (record.store.secret === secret) return
    await this.credentials.deleteRecord(credentialKey('ui-rag', secret))
  }
}
