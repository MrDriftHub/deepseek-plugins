import pg from 'pg'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { PostgresChunks } from './postgres-chunks.js'
import { PostgresCatalog, createTables } from './postgres-catalog.js'
import { RagError, requireValue, string } from '../validation.js'

function draft(input) {
  requireValue(input.ssl === undefined || typeof input.ssl === 'boolean', 400, '请检查连接加密')
  const schema = string(input.schema, 63, '数据库 Schema')
  requireValue(/^[a-zA-Z_][a-zA-Z_0-9]*$/.test(schema) && !/^(pg_|information_schema$)/i.test(schema),
    400, 'Schema 请使用字母、数字和下划线，且不能以数字开头')
  const address = string(input.address, 1600, '连接地址')
  let url
  try { url = new URL(address) } catch {}
  requireValue(url && ['postgres:', 'postgresql:'].includes(url.protocol) &&
    url.hostname && !url.password && !url.search && !url.hash &&
    url.username && /^\/[^/]+$/.test(url.pathname) && (!url.port || Number(url.port) > 0),
    400, '请填写包含用户名和库名的 PostgreSQL 地址，密码单独填写')
  const config = { engine: 'postgres', address: url.href, schema, ssl: input.ssl === true, secret: '' }
  parameters(config)
  return config
}

function parameters(config) {
  const url = new URL(config.address)
  try {
    const host = decodeURIComponent(url.hostname).replace(/^\[|\]$/g, '')
    const user = decodeURIComponent(url.username)
    const database = decodeURIComponent(url.pathname.slice(1))
    if (!/^[a-zA-Z0-9_.:-]+$/.test(host) || /[\0\r\n/]/.test(user + database)) throw new Error()
    return { host, port: Number(url.port || 5432), user, database, ssl: config.ssl }
  } catch { throw new RagError(400, '请检查 PostgreSQL 主机、用户名和库名') }
}

function poolFor(config, password) {
  requireValue(password, 400, '请填写数据库密码')
  const pool = new pg.Pool({
    ...parameters(config), password, max: 5, connectionTimeoutMillis: 8000,
    statement_timeout: 60000, lock_timeout: 5000, idleTimeoutMillis: 30000,
  })
  pool.on('error', () => {}) // pg discards the failed idle connection.
  return pool
}

const names = ['rag_libraries', 'rag_documents', 'rag_generations', 'rag_chunks', 'rag_chunk_bodies']

// Dedicated schemas do not share the Host's kv_* rows, migrations or writer lease.
class DedicatedDatabase {
  standalone = true
  namespace = 'rag'
  constructor(config, password, space) {
    this.schema = config.schema
    this.pool = poolFor(config, password)
    this.space = space
    this.meta = this.table('rag_storage_meta')
    this.token = randomUUID()
  }
  table(name) { return '"' + this.schema + '"."' + name + '"' }
  ownedPool() { return this.pool }
  read(run) { return run(this.pool) }
  async guardWrite(client) {
    const { rowCount } = await client.query('SELECT 1 FROM ' + this.meta +
      ' WHERE space=$1 AND writer=$2 FOR SHARE', [this.space, this.token])
    requireValue(rowCount, 409, '业务库已由其他实例接管，请重新加载插件')
  }
  async prepare(config, test, restore, current, catalog) {
    const client = await this.pool.connect()
    try {
      await client.query('BEGIN')
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [this.meta])
      const result = await client.query("SELECT has_schema_privilege($1, 'USAGE') AND has_schema_privilege($1, 'CREATE') AS ok",
        [this.schema])
      requireValue(result.rows[0].ok, 400, '请授权使用 Schema 和创建表')
      const existing = await client.query('SELECT to_regclass($1) AS meta, to_regclass($2) AS host',
        [this.meta, this.table('_dsh_persistence_meta')])
      const relations = await client.query('SELECT to_regclass(name) AS relation FROM unnest($1::text[]) name',
        [names.map(name => this.table(name))])
      const count = relations.rows.filter(r => r.relation).length
      requireValue(!existing.rows[0].host && (!count || existing.rows[0].meta && count === names.length),
        409, '该 Schema 已有其他业务表或表不完整，请使用独立 Schema')
      if (!existing.rows[0].meta) {
        requireValue(!restore && !current, 409, '业务库标识缺失，请核对连接或恢复备份')
        await client.query('CREATE TABLE ' + this.meta + ' (space uuid PRIMARY KEY, id uuid UNIQUE NOT NULL, writer uuid NOT NULL)')
      }
      const { rows } = await client.query('SELECT id,writer FROM ' + this.meta + ' WHERE space=$1', [this.space])
      if (restore || current) {
        requireValue(rows[0]?.id === config.id && count === names.length, 409, '业务库标识不一致，请核对连接或恢复备份')
        if (current) requireValue(rows[0].writer === current.token, 409, '业务库已由其他实例接管')
      }
      if (count && !current && !restore && !test) {
        const conflict = await client.query('SELECT 1 FROM ' + catalog.tables.libraries + ' WHERE scope=$1 LIMIT 1', [catalog.scope])
        requireValue(!conflict.rowCount, 409, '目标已有知识库数据，请核对连接')
      }
      if (count) {
        for (const name of names) {
          const rights = await client.query("SELECT bool_and(has_table_privilege($1,p)) AS ok FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) p", [this.table(name)])
          requireValue(rights.rows[0].ok, 400, '请授予知识库表读写权限')
        }
      }
      if (!count) {
        await catalog.chunks.createTables(client)
        await createTables(client, catalog.tables)
        await client.query('CREATE INDEX rag_documents_page_idx ON ' + catalog.tables.documents +
          ' (scope,library_id,updated DESC,id) WHERE retired_at IS NULL')
      }
      if (test || current) {
        await client.query('ROLLBACK')
        return
      }
      config.id = rows[0]?.id || randomUUID()
      await client.query('INSERT INTO ' + this.meta + ' (space,id,writer) VALUES ($1,$2,$3) ' +
        'ON CONFLICT (space) DO UPDATE SET writer=excluded.writer', [this.space, config.id, this.token])
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {})
      throw error
    } finally { client.release() }
  }
}

// Only project public connection fields from the live client. Never copy a DSN,
// password, SSL options or credential reference into the settings response.
async function deployed(chunks) {
  if (!(chunks instanceof PostgresChunks)) return
  return chunks.db.read(async pool => {
    const client = await pool.connect()
    try {
      const { host, port, user, database, ssl } = client
      const hostname = host.includes(':') ? '[' + host + ']' : host
      const address = 'postgresql://' + encodeURIComponent(user) + '@' + hostname +
        ':' + port + '/' + encodeURIComponent(database)
      return { engine: 'postgres', address, schema: chunks.db.schema, ssl: !!ssl, hasSecret: true }
    } finally { client.release() }
  })
}

async function verify(chunks) {
  try {
    await chunks.read('SELECT 1 FROM ' + chunks.chunks + ' LIMIT 0')
  } catch { throw new RagError(503, '无法读取当前业务数据库，请检查连接和读写权限') }
}

async function stage(config, password, { namespace, library, doc, WriteQueue, test, restore, active }) {
  const current = active?.chunks.db
  const db = new DedicatedDatabase(config, password, namespace)
  try {
    const chunks = new PostgresChunks(db, namespace)
    const metadata = new PostgresCatalog(chunks, library, doc, new WriteQueue())
    await db.prepare(config, test, restore, current, metadata)
    if (test) { await db.pool.end(); return }
    const discard = () => db.pool.end()
    if (current) return {
      discard,
      commit() {
        const old = current.pool
        current.pool = db.pool
        return old.end()
      },
    }
    await chunks.checkTables()
    await metadata.open()
    const target = { metadata, chunks, libraries: metadata.libraries, docs: metadata.docs }
    async function close() {
      try { await metadata.close() } finally { await discard() }
    }
    return { target, discard: close }
  } catch (error) {
    await db.pool.end().catch(() => {})
    if (error instanceof RagError) throw error
    throw new RagError(503, '无法使用业务数据库，请检查地址、密码、Schema 和读写权限')
  }
}

export const postgres = {
  label: 'PostgreSQL',
  addressExample: 'postgresql://user@host:5432/database',
  defaults: { schema: 'public', ssl: false },
  config: z.object({
    engine: z.literal('postgres'), address: z.string(), schema: z.string(),
    secret: z.string(), ssl: z.boolean(), id: z.string().uuid().optional(),
  }),
  draft, deployed, verify, stage,
  sameDestination: (a, b) => a.address === b.address && a.schema === b.schema,
}
