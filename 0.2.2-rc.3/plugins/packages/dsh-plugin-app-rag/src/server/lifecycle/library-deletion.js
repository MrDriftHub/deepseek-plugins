import { createHash } from 'node:crypto'
import { indexKey } from '../vectors/embeddings.js'
import { requireValue } from '../contracts/state.js'
import { ledgerStore, sameVectorDestination, withVectors } from '../vectors/access.js'

function vectorRecords(repo, libraryId) {
  const records = []
  const generationOwners = new Map()
  for (const [, doc] of repo.docs.entries()) {
    generationOwners.set(doc.generation || doc.id, doc)
    if (doc.rebuild) generationOwners.set(doc.rebuild.generation, doc)
  }
  for (const row of repo.vectors.entries()) {
    const v = row[1], docLibrary = repo.docs.get(v.docId)?.libraryId
    const generationOwner = generationOwners.get(v.generation)
    if (v.libraryId !== libraryId && docLibrary !== libraryId && generationOwner?.libraryId !== libraryId) continue
    requireValue((!docLibrary || !v.libraryId || docLibrary === v.libraryId)
        && (!generationOwner || generationOwner.id === v.docId),
      409, '向量清理记录与文档的归属冲突，请管理员核对库和文档标识后重试')
    records.push(row)
  }
  return records
}

async function prepareRoutes(service, libraryId, documents) {
  const { repo, signal } = service
  const existing = vectorRecords(repo, libraryId)
  const active = new Set()
  for (const [key, v] of existing) {
    if (!key.startsWith('repair-pending-')) active.add(JSON.stringify([v.docId, v.generation, v.key]))
    // The independent collector must still know the library if the final catalog commit
    // succeeds but its acknowledgement is lost before the deletion ledger is cleared.
    if (!v.libraryId) await repo.vectors.put(key, { ...v, libraryId })
  }
  const missing = documents.filter(d => d.indexKey &&
    !active.has(JSON.stringify([d.id, d.generation || d.id, d.indexKey])))
  if (!missing.length) return
  const config = repo.settings.get()
  const locations = new Map()
  function add(profile, store, dimension) {
    if (!locations.has(profile)) locations.set(profile, new Map())
    locations.get(profile).set(JSON.stringify([store, dimension]), { store, dimension })
  }
  for (const [, v] of repo.vectors.entries()) add(v.key, v.store, v.dimension)
  if (config.model.dimension) add(indexKey(config), ledgerStore(config.store), config.model.dimension)
  for (const doc of missing) {
    const candidates = [...(locations.get(doc.indexKey)?.values() || [])]
    const generation = doc.generation || doc.id
    const count = await service.chunks.count(generation)
    let found = false
    for (const { store, dimension } of candidates) {
      signal.throwIfAborted()
      const section = sameVectorDestination(store, config.store) ? { ...store, secret: config.store.secret } : store
      try {
        if (count > 0) await withVectors(service.engines, section, await service.config.key(section), async driver => {
          requireValue(driver.verifyGenerations, 409, '存储不支持核对向量代次')
          await driver.verifyGenerations(config.namespace, doc.indexKey, dimension, [{generation, count}])
          found = true
        })
      } catch {
        signal.throwIfAborted()
      }
      if (found) break
    }
    requireValue(found, 409, '缺少可核实的已发布向量位置，请管理员恢复原存储及向量清理记录后重试')
    // Generation UUIDs are unique. Remove this exact generation at all known locations
    // for the profile, including historical copies left by a store migration.
    for (const [index, { store, dimension }] of candidates.entries()) {
      const location = { libraryId, docId: doc.id, generation, key: doc.indexKey, store, dimension }
      const hash = createHash('sha256').update(JSON.stringify(location)).digest('hex')
      // Only the final durable write completes recovery of all known destinations.
      const prefix = index + 1 === candidates.length ? 'repair-complete-' : 'repair-pending-'
      await repo.vectors.put(prefix + hash, location)
    }
  }
}

// Reuse the driver connection for a destination. Older adapters accept one generation per request.
async function removeVectors(service, records) {
  const config = service.repo.settings.get()
  const groups = new Map()
  for (const [, v] of records) {
    const store = sameVectorDestination(v.store, config.store)
      ? { ...v.store, secret: config.store.secret } : v.store
    const key = JSON.stringify([store, v.key, v.dimension])
    if (!groups.has(key)) groups.set(key, { store, profile: v.key, dimension: v.dimension, generations: new Set() })
    groups.get(key).generations.add(v.generation)
  }
  for (const { store, profile, dimension, generations } of groups.values()) {
    service.signal.throwIfAborted()
    await withVectors(service.engines, store, await service.config.key(store), async driver => {
      if (driver.removeMany) {
        await driver.removeMany(config.namespace, profile, [...generations], dimension, service.signal)
      } else {
        for (const generation of generations) {
          service.signal.throwIfAborted()
          await driver.remove(config.namespace, profile, generation, dimension)
        }
      }
    })
  }
}

export async function purgeLibrary(service, libraryId) {
  const { repo, signal, importQueue } = service
  const builds = [...service.indexTasks].filter(task => task.libraryId === libraryId)
  for (const task of builds) task.controller.abort()
  // A driver may have accepted a vector write just before the deletion marker was committed.
  // Join those writes before deleting their destination. Never wait while holding either writer.
  await Promise.all([
    Promise.allSettled(builds.map(task => task.work)),
    importQueue?.discardLibrary(libraryId),
  ])
  const documents = Array.from(repo.docs.entries(), ([, doc]) => doc).filter(doc => doc.libraryId === libraryId)
  await prepareRoutes(service, libraryId, documents)
  if (service.files.removeLibraryDirectories) {
    for (const doc of documents) {
      signal.throwIfAborted()
      if (!doc.storage) await service.files.removeLegacy?.(doc, signal)
    }
    await service.files.removeLibraryDirectories(libraryId, signal)
  } else {
    for (const doc of documents) {
      signal.throwIfAborted()
      await service.removeOriginals(doc)
    }
  }

  // Keep the routing ledger until every destination has acknowledged deletion.
  // A concurrent cutover may register another copy before the final database phase.
  let records
  for (;;) {
    signal.throwIfAborted()
    records = vectorRecords(repo, libraryId)
    await removeVectors(service, records)
    const removed = new Map(records.map(([key, value]) => [key, value]))
    const complete = await service.writer.run(() => {
      signal.throwIfAborted()
      if (vectorRecords(repo, libraryId).some(([key, value]) => removed.get(key) !== value
          && JSON.stringify(removed.get(key)) !== JSON.stringify(value))) return false
      service.finalizingLibraries.add(libraryId)
      return true
    })
    if (complete) break
  }
  try {
    // This library is sealed. Other libraries can continue accepting edits and uploads
    // during a large database purge. User exclusion lists are shared across libraries.
    await importQueue?.forgetLibrary(libraryId)
    await service.writer.run(async () => {
      for (const [account, ids] of repo.excluded.entries()) {
        if (ids.includes(libraryId)) await repo.excluded.put(account, ids.filter(id => id !== libraryId))
      }
    })
    if (repo.metadata) await repo.metadata.purgeLibrary(libraryId)
    else {
      for (const doc of documents) {
        await service.chunks.delete(doc.generation || doc.id)
        if (doc.rebuild) await service.chunks.delete(doc.rebuild.generation)
        await repo.docs.delete(doc.id)
      }
      await repo.libraries.delete(libraryId)
    }
    // Keep receipts and their credentials until the catalog transaction has committed.
    // Detached receipts from an interrupted acknowledgement are also collected on startup.
    for (const [key] of records) await repo.vectors.delete(key)
    await service.writer.run(async () => {
      for (const secret of new Set(records.map(([, v]) => v.store.secret))) await service.config.releaseKey(secret)
    })
    service.kick()
  } finally {
    service.finalizingLibraries.delete(libraryId)
  }
}
