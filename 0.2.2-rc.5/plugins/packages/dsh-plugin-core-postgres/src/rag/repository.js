import { PostgresChunks } from './chunks.js'
import { PostgresCatalog } from './catalog.js'

export async function openCatalog(database, options) {
  const { namespace, settings, doc, library, writer } = options
  const chunks = new PostgresChunks(database, namespace, options)
  if (!await chunks.matchesDomain(settings.routeToken)) return
  if (settings.chunkStorage) {
    await chunks.checkTables()
  } else {
    // Never silently bind an existing KV catalogue to empty relations.
    const old = await database.read(pool => pool.query(`SELECT 1 FROM ${database.table('kv_records')}
      WHERE namespace=$1 AND unit='ui_rag' AND table_name IN ('libraries','documents','chunks') LIMIT 1`,
    [database.namespace]))
    if (old.rowCount) throw new Error('知识库仍有未切换的 KV 数据，请先离线核验并迁移')
    await chunks.initialize()
    await chunks.checkTables()
  }
  const metadata = await new PostgresCatalog(chunks, library, doc, writer).open(settings)
  return { metadata, chunks }
}
