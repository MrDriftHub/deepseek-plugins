import { z } from 'zod'
import { id, word, library, doc, section, importJob, settings, storedSettings,
  defaults, newId, requireValue, retireModelKey, WriteQueue } from '../contracts/state.js'
import { terms } from '../search/retrieval.js'
import { DomainChunks } from './domain-chunks.js'

/** @param {import('../../contracts/persistence.js').RagPersistenceV1} persistence */
export async function openRepository(storage, persistence, useHost = !!persistence) {
  if (persistence && (persistence.version !== 1 || typeof persistence.open !== 'function' ||
    !persistence.engine)) throw new Error('Invalid persistence.rag v1')
  const bindings = () => ({
    library, doc, writer: new WriteQueue(), terms,
  })
  const domain = await storage.open({
    name: 'ui_rag',
    version: 1,
    layout: 'per-record',
    global: { schema: storedSettings, initial: { namespace: null, revision: '0', ...defaults } },
    tables: {
      ...(useHost ? {} : {
        libraries: { valueSchema: library },
        documents: { valueSchema: doc },
        chunks: { valueSchema: z.array(section) },
      }),
      excluded: { valueSchema: z.array(id) },
      imports: { valueSchema: importJob },
      import_order: { valueSchema: z.array(id) },
      vectors: {
        valueSchema: z.object({
          docId: id,
          libraryId: id.optional(),
          generation: id,
          key: word,
          dimension: z.number(),
          builtFor: id.optional(),
          store: settings.shape.store,
        }),
      },
    },
  })
  try {
    const stored = domain.global.get()
    const config = stored.modelRollback || stored.modelSwitch?.rollback !== undefined
      ? retireModelKey(settings.parse(stored), stored.modelRollback?.model.secret) : stored
    const space = config.namespace || newId()
    let chunks, metadata
    if (useHost) {
      // The domain facility routes each domain independently and exposes no route
      // getter. A fresh token distinguishes this medium even after a cloned backup.
      requireValue([config.chunkStorage, config.catalogStorage].every(v => !v || v === persistence.engine),
        503, '业务存储与知识库数据来源不匹配')
      const routeToken = newId()
      await domain.global.set({ ...config, namespace: space, routeToken })
      const opened = await persistence.open({
        ...bindings(), namespace: space,
        settings: { routeToken, chunkStorage: config.chunkStorage, catalogStorage: config.catalogStorage },
      })
      if (!opened) {
        await domain.close()
        return openRepository(storage, persistence, false)
      }
      chunks = opened.chunks
      metadata = opened.metadata
      if (!config.catalogStorage || !config.chunkStorage) {
        // Publish the durable route in the domain cache before serving requests.
        await domain.global.set({ ...domain.global.get(), chunkStorage: persistence.engine, catalogStorage: persistence.engine })
      }
    } else {
      requireValue(!config.chunkStorage && !config.catalogStorage, 503, '当前业务存储无法读取已迁移的知识库分块')
      if (!config.namespace || config !== stored) await domain.global.set({ ...config, namespace: space })
      chunks = new DomainChunks(domain.table('chunks'))
    }
    const repo = {
      settings: domain.global,
      metadata,
      libraries: metadata?.libraries ?? domain.table('libraries'),
      docs: metadata?.docs ?? domain.table('documents'),
      chunks,
      vectors: domain.table('vectors'),
      excluded: domain.table('excluded'),
      imports: domain.table('imports'),
      importOrder: domain.table('import_order'),
      close: async () => {
        await metadata?.close()
        await domain.close()
      },
    }
    return repo
  } catch (e) {
    await domain.close()
    throw e
  }
}
