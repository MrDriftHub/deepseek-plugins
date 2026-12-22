import { defaultChunking, generationOf, newId, requireValue, importFailure } from '../contracts/state.js'
import { scope, record } from '../transport/audit.js'
import { observe } from '../transport/events.js'
import { annotateChunks } from './chunk-stats.js'
import { embed, indexKey } from '../vectors/embeddings.js'
import { ledgerStore } from '../vectors/access.js'

export async function indexDocument(service, id, signal = service.signal, checkImport) {
  const libraryId = service.repo.docs.get(id)?.libraryId
  if (!libraryId || service.repo.libraries.get(libraryId)?.deleting) return
  const controller = new AbortController()
  const work = service.buildIndex(id, AbortSignal.any([signal, controller.signal]), checkImport)
  const task = { libraryId, controller, work }
  service.indexTasks.add(task)
  try {
    return await work
  } finally {
    service.indexTasks.delete(task)
  }
}

export async function buildDocumentIndex(service, id, signal, checkImport) {
  return observe(service, 'index', checkImport ? 'import' : 'background', signal, async metrics => {
    const started = performance.now()
    const doc = service.repo.docs.get(id)
    const actor = checkImport && doc?.authorId ? { id: doc.authorId, name: doc.author } : null
    const context = scope(service, actor, 'Index', { taskId: doc?.importId, resource: id, operation: checkImport ? 'import' : 'rebuild' })
    let failure
    metrics.documentId = id
    metrics.libraryId = service.repo.docs.get(id)?.libraryId
    metrics.stage = 'prepare'
    try {
      await build(service, id, signal, checkImport, metrics, context)
    } catch (error) {
      failure = error
      if (Object.hasOwn(stageNames, error?.stage)) metrics.stage = stageNames[error.stage]
      throw error
    } finally {
      const current = service.repo.docs.get(id)
      const status = signal.aborted ? 'cancelled' : metrics.status ?? (failure ? 'failed' : 'success')
      record(context, 'index', '文档', id, { documentId: id, libraryId: doc?.libraryId, name: doc?.name,
        generation: doc?.rebuild?.generation || (doc && generationOf(doc)), chunking: doc?.rebuild?.chunking || doc?.chunking },
        { ...metrics, status, publication: current?.status, message: current?.message }, started,
        failure ?? (status === 'success' ? null : new Error(status)))
    }
  })
}

const stageNames = {
  '读取已存分块': 'loadChunks', '读取原件': 'read', '文档解析': 'parse',
  '文本清洗': 'parse', '文本分块': 'chunk', '语义分块': 'chunk', '保存解析正文': 'saveText',
  '保存文本分块': 'saveChunks', '连接向量存储': 'connect',
  '登记向量索引': 'register', '文本向量化': 'embedding', '写入向量存储': 'vector',
  '发布索引状态': 'publish',
}

async function build(service, id, signal, checkImport, metrics, context) {
  const check = checkImport ?? (() => {})
  const config = service.repo.settings.get(),
    key = indexKey(config)
  const doc = await service.writer.run(async () => {
    const current = service.repo.docs.get(id)
    signal.throwIfAborted()
    check()
    if (!service.indexable(current) || service.repo.libraries.get(current.libraryId)?.closing) return
    // On retry give partially written vector batches a fresh destination.
    let rebuild = current.rebuild
    if (rebuild && (await service.chunks.count(rebuild.generation))) rebuild = { ...rebuild, generation: newId() }
    const next = { ...current, published: service.hasPublication(current), rebuild, status: 'indexing', pending: key, message: undefined }
    await service.repo.docs.put(id, next)
    return next
  })
  if (!doc) { metrics.status = 'cancelled'; return }
  const generation = doc.rebuild?.generation || generationOf(doc)
  const chunking = doc.rebuild?.chunking || doc.chunking || defaultChunking
  Object.assign(metrics, {
    generation, strategy: chunking.strategy, revision: config.revision,
    dimension: config.model.dimension, chunks: 0, vectors: 0,
  })
  const currentTask = () => {
    signal.throwIfAborted()
    check()
    const current = service.repo.docs.get(id)
    return (
      !service.repo.libraries.get(doc.libraryId)?.deleting && current?.status === 'indexing' &&
      current.pending === key &&
      (current.rebuild?.generation || generationOf(current)) === generation
    )
  }
  let rebuiltText, failure,
    message,
    vectorReady = false
  let stage = '读取已存分块'
  try {
    let chunks = await service.chunks.get(generation)
    metrics.reusedChunks = !!chunks
    let credential
    const embedTexts = async (texts) => {
      try {
        credential ??= service.config.key(config.model)
        return await embed(config.model, await credential, texts, signal, false, context)
      } catch (error) { throw importFailure('文本向量化', error) }
    }
    if (!chunks) {
      stage = '读取原件'
      const bytes = await service.files.read(doc, doc.visibility, signal)
      stage = '文档解析'
      const parsed = await service.parse(
        doc.name,
        bytes,
        signal,
        chunking,
        config.model.dimension ? embedTexts : undefined,
      )
      stage = '保存解析正文'
      await service.writer.run(async () => {
        requireValue(currentTask(), 409, '文档已更新')
        let existing
        // A rebuild always starts with an empty generation. Keep its new body
        // private until it can be published together with the new offsets.
        if (doc.rebuild) rebuiltText = parsed.parsedText
        else if (service.repo.metadata) existing = await service.repo.metadata.saveParsedText(doc, parsed.parsedText)
        else {
          const current = service.repo.docs.get(id)
          existing = current.parsedText
          if (!current.parsedText) await service.repo.docs.put(id, { ...current, parsedText: parsed.parsedText })
        }
        stage = '保存文本分块'
        const body = existing ?? parsed.parsedText
        chunks = annotateChunks(parsed.chunks, body, body === parsed.parsedText)
        await service.chunks.put(generation, chunks, doc)
      })
    }
    metrics.chunks = chunks.length
    if (config.model.dimension) {
      chunks = chunks.filter(chunk => chunk.role !== 'parent')
      stage = '连接向量存储'
      const storeKey = await service.config.key(config.store)
      stage = '登记向量索引'
      await service.writer.run(async () => {
        requireValue(currentTask(), 409, '文档已更新')
        await service.repo.vectors.put(generation + '-' + key, {
          docId: id,
          libraryId: doc.libraryId,
          generation,
          key,
          dimension: config.model.dimension,
          store: ledgerStore(config.store),
        })
      })
      stage = '连接向量存储'
      await service.vectorAccess.use(config.store, storeKey, async (store) => {
        for (let start = 0; start < chunks.length; start += 32) {
          requireValue(currentTask(), 409, '文档已更新')
          stage = '文本向量化'
          const vectors = await embedTexts(chunks.slice(start, start + 32).map((c) => c.text))
          requireValue(currentTask(), 409, '文档已更新')
          stage = '写入向量存储'
          await store.put(config.namespace, key, generation, config.model.dimension, vectors, start)
          metrics.vectors += vectors.length
        }
      })
      vectorReady = true
    }
  } catch (e) {
    failure = importFailure(stage, e)
    message = failure.message
    metrics.stage = stageNames[failure.stage] ?? stageNames[stage]
    metrics.status = 'failed'
  }
  if (service.signal.aborted) return
  const publish = () => service.writer.run(async () => {
    if (!currentTask()) { metrics.status = 'cancelled'; return }
    const d = service.repo.docs.get(id),
      changed = indexKey(service.repo.settings.get()) !== key
    const status = changed ? 'queued' : message ? 'failed' : 'ready'
    if (d.rebuild && (changed || message)) {
      await service.repo.docs.put(id, { ...d, status, message })
    } else {
      await service.repo.docs.put(id, {
        ...d,
        status,
        published: service.hasPublication(d) || status === 'ready',
        ...(rebuiltText !== undefined && { parsedText: rebuiltText }),
        message,
        chunking,
        rebuild: undefined,
        generation: (await service.chunks.count(generation)) ? generation : undefined,
        indexKey: vectorReady ? key : undefined,
      })
    }
    if (changed) {
      service.wake = true
      metrics.status = 'cancelled'
      metrics.stage = 'superseded'
    } else if (!failure) metrics.stage = 'publish'
  })

  // Queue cancellation and first publication take the queue lock in the same
  // order as removal. A cancelled upload cannot become visible during a DB write.
  try {
    if (checkImport && service.importQueue) await service.importQueue.writer.run(publish)
    else await publish()
  } catch (error) { throw importFailure('发布索引状态', error) }
  if (failure && checkImport) throw failure
}
