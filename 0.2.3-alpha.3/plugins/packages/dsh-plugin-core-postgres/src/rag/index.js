import { secretStore } from '../settings/secrets.js'
import { openCatalog } from './repository.js'

export const name = 'rag-persistence-postgres'
export const inject = ['postgresPersistence', 'storageDomain']

const methods = (source, keys) => Object.fromEntries(keys.map(key => [key, source[key].bind(source)]))

// The service never exports a pool, a table name or an arbitrary SQL operation.
/** @returns {import('../contracts/rag.js').RagPersistenceV1} */
export function createRagPersistence(database, storageDomain) {
  function view({ metadata, chunks }) {
    return Object.freeze({
      libraries: metadata.libraries, docs: metadata.docs,
      metadata: Object.freeze({
        libraries: metadata.libraries, docs: metadata.docs,
        ...methods(metadata, ['saveParsedText', 'parsedCharacters', 'readWindow', 'readParsedText',
          'searchableLibraryIds', 'documentPage', 'close', 'pruneSuperseded', 'purgeLibrary']),
      }),
      chunks: Object.freeze(methods(chunks, ['get', 'put', 'count', 'hasAny', 'delete', 'prune', 'search', 'searchScope', 'hydrate', 'parentKeys'])),
    })
  }
  return Object.freeze({
    version: 1, engine: 'postgres',
    domain: Object.freeze({
      open(spec) {
        if (spec.name !== 'ui_rag') throw new Error('Storage unit outside RAG scope')
        return storageDomain.open({ ...spec, name: 'ui_rag' })
      },
    }),
    credentials: secretStore(database, 'dsh_rag_credentials'),
    async open(options) {
      const target = await openCatalog(database, options)
      return target && view(target)
    },
  })
}

export function apply(ctx) {
  ctx.provide('persistence.rag', createRagPersistence(ctx.get('postgresPersistence'), ctx.storageDomain))
}
