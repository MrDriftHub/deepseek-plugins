import pg from 'pg'
import { createHash } from 'node:crypto'
import { RagError, requireValue } from '../contracts/state.js'

const maxHnswDimensions = 2000
function validatePgDimension(dim) {
  requireValue(Number.isInteger(dim) && dim > 0 && dim <= 16000, 422, 'pgvector 的 vector 类型支持 1 至 16000 维')
}
const ops = {
  cosine: { operator: '<=>', type: 'vector_cosine_ops' },
  l2: { operator: '<->', type: 'vector_l2_ops' },
}
const quote = (s) => '"' + s.replaceAll('"', '""') + '"'
const pgAddress = (config) => config.address || process.env.DSH_RAG_VECTOR_URL?.trim()
const pgSchema = (config) => config.schema || process.env.DSH_RAG_VECTOR_SCHEMA?.trim()
const legacySchema = 'ui_rag_vectors'

// Saved cleanup records must never follow a deployment URL to a different database.
// Persist a location digest; environment credentials stay in the environment.
function pgDestination(config) {
  const raw = pgAddress(config)
  const schema = pgSchema(config) || legacySchema
  if (!raw) return undefined
  let url
  try { url = new URL(raw) } catch { throw new RagError(409, '向量存储连接地址无效') }
  const params = new URLSearchParams(url.search)
  params.delete('password')
  params.sort()
  const database = url.pathname.length > 1 ? url.pathname : url.username
  return createHash('sha256')
    .update(JSON.stringify([url.host, database, params.toString(), schema]))
    .digest('hex')
}

export class PgVectorStore {
  constructor(config, secret) {
    this.config = config
    const address = pgAddress(config)
    requireValue(address, 409, '请配置向量存储连接地址')
    this.legacy = !pgSchema(config)
    const schema = pgSchema(config) || legacySchema
    requireValue(!schema.includes('\0') && Buffer.byteLength(schema) <= 63, 409, '向量存储 schema 名称无效')
    requireValue(!config.destination || config.destination === pgDestination(config), 409,
      '向量存储位置已变更，请通过原连接处理此索引')
    this.schema = schema
    const connection = new URL(address)
    if (config.address && secret) connection.password = secret
    this.pool = new pg.Pool({
      connectionString: connection.href,
      max: 3,
      connectionTimeoutMillis: 5000,
      statement_timeout: 30000,
      application_name: 'dsh-ui-rag',
    })
    this.pool.on('error', () => {}) // Queries report their own failures. Idle connections can be replaced.
    this.prepared = new Map()
  }
  async test() {
    const { rows } = await this.pool.query(
      "SELECT n.nspname, e.extversion, EXISTS (SELECT 1 FROM pg_namespace WHERE nspname=$1) AS configured, " +
      "EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace s ON s.oid=c.relnamespace " +
      "WHERE s.nspname=$1 AND c.relkind='r' AND c.relname ~ '^(rag_)?embedding_[0-9]+$') AS legacy " +
      "FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace WHERE e.extname='vector'", [this.schema])
    requireValue(rows.length, 409, '所选数据库尚未启用 vector 扩展')
    requireValue(!this.legacy || rows[0].legacy, 409,
      '请在向量存储设置或 DSH_RAG_VECTOR_SCHEMA 中指定已有的 schema')
    requireValue(rows[0].configured, 409, '所指定的向量存储 schema 不存在')
    const [major, minor] = rows[0].extversion.split('.').map(Number)
    this.iterative = major > 0 || minor >= 8
    return quote(rows[0].nspname)
  }
  async table(dim) {
    validatePgDimension(dim)
    if (!this.prepared.has(dim)) {
      const promise = this.prepare(dim).catch((error) => {
        this.prepared.delete(dim)
        throw error
      })
      this.prepared.set(dim, promise)
    }
    return this.prepared.get(dim)
  }
  async prepare(dim, create = true) {
    validatePgDimension(dim)
    const schema = await this.test()
    const name = 'rag_embedding_' + dim
    const table = quote(this.schema) + '.' + name
    const previous = quote(this.schema) + '.embedding_' + dim
    const hnsw = this.config.index === 'hnsw' && dim <= maxHnswDimensions
    const client = await this.pool.connect()
    try {
      await client.query('BEGIN')
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [table])
      const { rows: [names] } = await client.query(
        'SELECT to_regclass($1) IS NOT NULL AS current, to_regclass($2) IS NOT NULL AS previous', [table, previous])
      requireValue(!(names.current && names.previous), 409, '新旧向量表同时存在，请核对数据后再继续')
      if (names.previous) await client.query('ALTER TABLE ' + previous + ' RENAME TO ' + name)
      const exists = names.previous || names.current
      if (!create || this.legacy) {
        requireValue(!create || exists, 409, '新维度需显式配置向量存储 schema')
        await client.query('COMMIT')
        return exists ? { table, schema, hnsw } : undefined
      }
      await client.query(
        'CREATE TABLE IF NOT EXISTS ' +
          table +
          ' (space uuid NOT NULL, profile text NOT NULL, generation uuid NOT NULL, ordinal integer NOT NULL, embedding ' +
          schema +
          '.vector(' +
          dim +
          ') NOT NULL, PRIMARY KEY(space,profile,generation,ordinal))',
      )
      if (hnsw) {
        const metric = this.config.metric
        await client.query(
          'CREATE INDEX IF NOT EXISTS rag_' +
            dim +
            '_' +
            metric +
            ' ON ' +
            table +
            ' USING hnsw (embedding ' +
            schema +
            '.' +
            ops[metric].type +
            ')',
        )
      }
      await client.query('COMMIT')
      return { table, schema, hnsw }
    } catch (e) {
      await client.query('ROLLBACK')
      throw e
    } finally {
      client.release()
    }
  }
  async put(space, profile, generation, dim, vectors, offset = 0) {
    const { table, schema } = await this.table(dim)
    const client = await this.pool.connect()
    try {
      await client.query('BEGIN')
      for (let start = 0; start < vectors.length; start += 48) {
        const batch = vectors.slice(start, start + 48).map((v) => JSON.stringify(v))
        await client.query(
          'INSERT INTO ' +
            table +
            ' (space,profile,generation,ordinal,embedding) ' +
            'SELECT $1,$2,$3,$4::int+i::int-1,v::' +
            schema +
            '.vector FROM unnest($5::text[]) WITH ORDINALITY AS x(v,i) ' +
            'ON CONFLICT (space,profile,generation,ordinal) DO UPDATE SET embedding=EXCLUDED.embedding',
          [space, profile, generation, offset + start, batch],
        )
      }
      await client.query('COMMIT')
    } catch (e) {
      await client.query('ROLLBACK')
      throw e
    } finally {
      client.release()
    }
  }
  async verifyGenerations(space, profile, dimension, expected) {
    if (!expected.length) return
    const { table } = await this.table(dimension)
    // The existing primary key makes the ordinal range unique per generation.
    for (let start = 0; start < expected.length; start += 256) {
      const batch = expected.slice(start, start + 256)
      const { rows } = await this.pool.query(
        'SELECT t.generation FROM unnest($3::uuid[],$4::int[]) t(generation,n) ' +
        'LEFT JOIN ' + table + ' v ON v.space=$1 AND v.profile=$2 AND v.generation=t.generation ' +
        'GROUP BY t.generation,t.n HAVING count(v.ordinal)<>t.n OR min(v.ordinal)<>0 ' +
        'OR max(v.ordinal)<>t.n-1 LIMIT 1',
        [space, profile, batch.map((r) => r.generation), batch.map((r) => r.count)],
      )
      requireValue(!rows.length, 409, '目标向量存储缺少当前文档的完整向量，请先迁移后再切换')
    }
  }
  async search(space, profile, generations, vector, limit) {
    if (!generations.length) return []
    const { table, schema, hnsw } = await this.table(vector.length)
    const operator = ' OPERATOR(' + schema + '.' + ops[this.config.metric].operator + ') '
    const distance = 'embedding' + operator + '$4::' + schema + '.vector'
    const filter = 'space=$1 AND profile=$2 AND generation=ANY($3::uuid[])'
    const args = [space, profile, generations, JSON.stringify(vector), limit]
    const select = 'SELECT generation,ordinal,' + distance + ' AS distance FROM ' + table + ' WHERE ' + filter
    // Adding zero keeps an approximate expression index out of the exact plan.
    const exact = select + ' ORDER BY (' + distance + ')+0, generation, ordinal LIMIT $5'
    let rows
    if (!hnsw) {
      rows = (await this.pool.query(exact, args)).rows
    } else {
      const client = await this.pool.connect()
      try {
        await client.query('BEGIN READ ONLY')
        if (this.iterative) await client.query("SET LOCAL hnsw.iterative_scan = 'strict_order'")
        rows = (await client.query(select + ' ORDER BY ' + distance + ' LIMIT $5', args)).rows
        if (rows.length < limit) {
          // For small authorized sets, exact distances fill a filtered ANN shortlist.
          // A capped primary-key probe avoids escalating to a full corpus scan.
          const large = await client.query('SELECT 1 FROM ' + table + ' WHERE ' + filter +
            ' LIMIT 1 OFFSET 4096', args.slice(0, 3))
          if (!large.rowCount) rows = (await client.query(exact, args)).rows
        }
        await client.query('COMMIT')
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      } finally {
        client.release()
      }
    }
    return rows.map((r) => ({
      key: r.generation + '/' + r.ordinal,
      score: this.config.metric === 'cosine' ? 1 - r.distance : 1 / (1 + r.distance),
    }))
  }
  async remove(space, profile, generation, dim) {
    return this.removeMany(space, profile, [generation], dim)
  }
  async removeMany(space, profile, generations, dim, signal) {
    const target = await this.prepare(dim, false)
    if (!target) return
    const { table } = target
    for (let offset = 0; offset < generations.length; offset += 128) {
      const group = generations.slice(offset, offset + 128)
      let cursor
      for (;;) {
        signal?.throwIfAborted()
        const args = [space, profile, group]
        if (cursor) args.push(cursor.generation, cursor.ordinal)
        // Even a single generation can have many vectors. Use the primary key
        // to advance in bounded transactions without counting or reading embeddings.
        const { rows } = await this.pool.query(`WITH batch AS (
            SELECT generation,ordinal FROM ${table}
            WHERE space=$1 AND profile=$2 AND generation=ANY($3::uuid[])
              ${cursor ? 'AND (generation,ordinal)>($4::uuid,$5::integer)' : ''}
            ORDER BY generation,ordinal LIMIT 4096
          ), removed AS (
            DELETE FROM ${table} v USING batch b
            WHERE v.space=$1 AND v.profile=$2 AND v.generation=b.generation AND v.ordinal=b.ordinal
            RETURNING v.generation,v.ordinal
          ) SELECT generation,ordinal FROM removed ORDER BY generation DESC,ordinal DESC LIMIT 1`, args)
        if (!rows.length) break
        cursor = rows[0]
      }
    }
  }
  async close() {
    await this.pool.end()
  }
}

export const pgvector = {
  ledgerStore(config) {
    if (config.destination) return config
    const destination = pgDestination(config)
    return destination ? { ...config, schema: pgSchema(config) || legacySchema, destination } : config
  },
  sameDestination(a, b) {
    return (a.destination ?? pgDestination(a)) === (b.destination ?? pgDestination(b))
  },
  label: 'PostgreSQL / pgvector',
  addressExample: 'postgresql://rag@postgres:5432/vectors',
  protocols: ['postgresql:', 'postgres:'],
  indexes: { hnsw: 'HNSW', exact: '精确检索' },
  indexHint: `选择 HNSW 时，超过 ${maxHnswDimensions} 维的向量会自动使用全维精确检索。`,
  metrics: { cosine: '余弦距离', l2: '欧氏距离' },
  validateDimension(_config, dimension) {
    validatePgDimension(dimension)
  },
  open: (config, secret) => new PgVectorStore(config, secret),
}
