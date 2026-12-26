import { generationOf, newId, requireValue, retireModelKey, rows, safeError } from '../contracts/state.js'
import { scope } from '../transport/audit.js'
import { embed } from './embeddings.js'
import { ledgerStore, withVectors } from './access.js'

export function newSwitch(model, total) {
  return { id: newId(), status: 'building', model, total, completed: 0, failed: 0 }
}

// The active generation stays searchable even during a separate re-chunking job.
function eligible(repo, doc) {
  if (!doc || doc.retiredAt !== undefined || ['deleting', 'archived', 'uploading'].includes(doc.status)) return false
  const lib = repo.libraries.get(doc.libraryId)
  return lib && !lib.deleting && lib.retiredAt === undefined &&
    (doc.published ?? (doc.status === 'ready' || !!doc.indexKey || !!(doc.generation && doc.rebuild)))
}

export function switchTargets(repo) {
  return repo.docs ? rows(repo.docs).filter(d => eligible(repo, d)) : []
}

function current(repo, doc) {
  const live = repo.docs.get(doc.id)
  return eligible(repo, live) && generationOf(live) === generationOf(doc)
}

// The catalog and the settings domain may be in different databases. A single
// durable settings write publishes the verified receipts. Until the catalog
// catches up (including after a crash), readers can use those receipts too.
export function publicationGenerations(repo, config) {
  if (!config.publishingModel) return
  const result = new Set()
  for (const [, v] of repo.vectors.entries()) {
    if (v.builtFor === config.publishingModel && v.key === config.model.profile) result.add(v.generation)
  }
  return result
}

// Called under the catalog writer. Copy only the index marker. Re-chunking
// intents, permissions, text and generation identifiers belong to the document.
export async function finishPublication(repo) {
  const config = repo.settings.get()
  const published = publicationGenerations(repo, config)
  if (!published) return
  for (const doc of switchTargets(repo)) {
    if (!published.has(generationOf(doc)) || doc.indexKey === config.model.profile) continue
    const next = { ...doc, indexKey: config.model.profile }
    if (!doc.rebuild && doc.status === 'failed') {
      next.status = 'ready'
      delete next.message
    }
    await repo.docs.put(doc.id, next)
  }
  const { publishingModel, ...updated } = config
  await repo.settings.set(updated)
}

// Register before the first batch so a concurrent library deletion can join
// the write, even when the driver cannot cancel a request already in flight.
async function stageDocument(service, job, doc, driver, credentials, signal) {
  const { repo } = service
  const controller = new AbortController()
  const active = AbortSignal.any([signal, controller.signal])
  const generation = generationOf(doc)
  const { model } = job
  const { dimension, profile: key } = model
  const { namespace, store } = repo.settings.get()
  // Keep cleanup receipts for different vector destinations distinct.
  const location = ledgerStore(store)
  const record = generation + '-' + key + (location.destination ? '-' + location.destination : '')
  const check = () => {
    active.throwIfAborted()
    requireValue(repo.settings.get().modelSwitch?.id === job.id && current(repo, doc), 409, '文档已更新')
  }
  const writeReceipt = (complete) => service.writer.run(async () => {
    check()
    await repo.vectors.put(record, {
      docId: doc.id, libraryId: doc.libraryId, generation, key, dimension, store: location,
      ...(complete && { builtFor: job.id }),
    })
  })
  const work = (async () => {
    check()
    const count = await service.chunks.count(generation)
    requireValue(Number.isSafeInteger(count) && count > 0, 409, '文档缺少分块')
    const target = { generation, count }
    const receipt = repo.vectors.get(record)
    if (receipt?.builtFor === job.id) {
      // Only reuse this job's verified work on retry or restart.
      check()
      try {
        await driver.verifyGenerations(namespace, key, dimension, [target])
        return target
      } catch (error) {
        if (error.status !== 409) throw error
      }
    }
    const blocks = (await service.chunks.get(generation))?.filter(c => c.role !== 'parent')
    requireValue(blocks?.length === count, 409, '文档分块不完整')
    await writeReceipt(false)
    for (let start = 0; start < count; start += 32) {
      check()
      const vectors = await embed(model, credentials, blocks.slice(start, start + 32).map(c => c.text), active, false,
        scope(service, null, 'Index', { operation: 'modelSwitch', taskId: job.id, resource: doc.id }))
      check()
      await driver.put(namespace, key, generation, dimension, vectors, start)
    }
    await writeReceipt(true)
    return target
  })()
  const task = { libraryId: doc.libraryId, controller, work }
  service.indexTasks.add(task)
  try { return await work }
  finally { service.indexTasks.delete(task) }
}

export async function runModelSwitch(service) {
  const { repo, writer } = service
  const { modelSwitch: job, store, namespace } = repo.settings.get()
  if (!job || job.status === 'failed') return
  const controller = new AbortController()
  service.modelController = controller
  const signal = AbortSignal.any([controller.signal, service.signal])
  const check = () => {
    signal.throwIfAborted()
    requireValue(repo.settings.get().modelSwitch?.id === job.id, 409, '切换任务已变更')
  }
  const progress = (changes) => writer.run(async () => {
    check()
    const config = repo.settings.get()
    await repo.settings.set({ ...config, modelSwitch: { ...config.modelSwitch, ...changes } })
  })
  try {
    const credentials = await service.config.key(job.model)
    await withVectors(service.engines, store, await service.config.key(store), async driver => {
      requireValue(typeof driver.verifyGenerations === 'function', 409, '向量存储不支持索引完整性校验')
      const staged = new Map()
      for (;;) {
        check()
        const docs = switchTargets(repo)
        const total = docs.length
        const missing = docs.filter(doc => !staged.has(generationOf(doc)))
        let completed = total - missing.length, failed = 0, message
        await progress({ status: 'building', total, completed, failed, message })
        for (const doc of missing) {
          check()
          if (!current(repo, doc)) continue
          try {
            const ready = await stageDocument(service, job, doc, driver, credentials, signal)
            staged.set(ready.generation, ready)
            completed++
          } catch (error) {
            check()
            if (!current(repo, doc)) continue
            failed++
            message ??= safeError(error)
          }
          await progress({ completed, failed })
        }
        if (failed) {
          await progress({ status: 'failed', message })
          return
        }
        const expected = switchTargets(repo).map(d => staged.get(generationOf(d)))
        if (expected.some(item => !item)) continue
        await progress({ status: 'verifying', completed: expected.length, total: expected.length })
        try {
          await driver.verifyGenerations(namespace, job.model.profile, job.model.dimension, expected)
        } catch (error) {
          check()
          if (error.status !== 409) throw error
          await progress({ status: 'failed', message: '新索引未通过完整性校验，请重试' })
          return
        }
        const published = await writer.run(async () => {
          check()
          // Uploads, rebuilds and deletions may finish while the adapter is
          // verifying. Only publish the exact set that passed verification.
          const live = switchTargets(repo)
          if (live.length !== expected.length || live.some((doc, i) =>
            generationOf(doc) !== expected[i].generation)) return false
          const { modelSwitch, ...config } = repo.settings.get()
          const next = { ...config, revision: newId(), model: job.model, publishingModel: job.id }
          await repo.settings.set(retireModelKey(next, config.model.secret))
          service.wake = true
          await finishPublication(repo)
          return true
        })
        if (published) return
      }
    })
  } catch (error) {
    if (!signal.aborted && repo.settings.get().modelSwitch?.id === job.id)
      await progress({ status: 'failed', message: safeError(error) })
  } finally {
    service.modelController = undefined
  }
}
