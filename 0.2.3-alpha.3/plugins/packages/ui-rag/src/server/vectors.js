import pg from 'pg'
import { RagError, requireValue } from './state.js'

const namespaceTable = 'ui_rag_vectors'
const ops = {
  cosine: { operator: '<=>', type: 'vector_cosine_ops' },
  l2: { operator: '<->', type: 'vector_l2_ops' },
}
const quote = (s) => '"' + s.replaceAll('"', '""') + '"'
export class PgVectorStore {
  constructor(config, secret) {
    this.config = config
    const address =
      config.address || process.env.DSH_RAG_VECTOR_URL || process.env.DSH_PERSISTENCE_POSTGRES_URL
    requireValue(address, 409, '请配置向量存储连接地址')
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
      "SELECT n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace WHERE e.extname='vector'",
    )
    requireValue(rows.length, 409, '所选数据库尚未启用 vector 扩展')
    return quote(rows[0].nspname)
  }
  async table(dim) {
    requireValue(Number.isInteger(dim) && dim > 0 && dim <= 16000, 422, '向量维度无效')
    requireValue(this.config.index !== 'hnsw' || dim <= 2000, 422, '超过 2000 维时请选择精确检索')
    if (!this.prepared.has(dim)) {
      const promise = this.prepare(dim).catch((error) => {
        this.prepared.delete(dim)
        throw error
      })
      this.prepared.set(dim, promise)
    }
    return this.prepared.get(dim)
  }
  async prepare(dim) {
    const schema = await this.test()
    const table = namespaceTable + '.embedding_' + dim
    const client = await this.pool.connect()
    try {
      await client.query('BEGIN')
      await client.query("SELECT pg_advisory_xact_lock(hashtext('dsh-ui-rag-vector-schema'))")
      await client.query('CREATE SCHEMA IF NOT EXISTS ' + namespaceTable)
      await client.query(
        'CREATE TABLE IF NOT EXISTS ' +
          table +
          ' (space uuid NOT NULL, profile text NOT NULL, generation uuid NOT NULL, ordinal integer NOT NULL, embedding ' +
          schema +
          '.vector(' +
          dim +
          ') NOT NULL, PRIMARY KEY(space,profile,generation,ordinal))',
      )
      if (this.config.index === 'hnsw') {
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
      return { table, schema }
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
  async search(space, profile, generations, vector, limit) {
    if (!generations.length) return []
    const { table, schema } = await this.table(vector.length)
    const operator = ' OPERATOR(' + schema + '.' + ops[this.config.metric].operator + ') '
    const distance = 'embedding' + operator + '$4::' + schema + '.vector'
    const filter = 'space=$1 AND profile=$2 AND generation=ANY($3::uuid[])'
    const args = [space, profile, generations, JSON.stringify(vector), limit]
    const exact =
      'WITH allowed AS MATERIALIZED (SELECT generation,ordinal,embedding FROM ' +
      table +
      ' WHERE ' +
      filter +
      ') SELECT generation,ordinal,' +
      distance +
      ' AS distance FROM allowed ORDER BY distance, generation, ordinal LIMIT $5'
    const approximate =
      'SELECT generation,ordinal,' +
      distance +
      ' AS distance FROM ' +
      table +
      ' WHERE ' +
      filter +
      ' ORDER BY ' +
      distance +
      ' LIMIT $5'
    let { rows } = await this.pool.query(this.config.index === 'exact' ? exact : approximate, args)
    // A filtered HNSW scan can undershoot when other accounts own most neighbors.
    if (this.config.index === 'hnsw' && rows.length < limit) ({ rows } = await this.pool.query(exact, args))
    return rows.map((r) => ({
      key: r.generation + '/' + r.ordinal,
      score: this.config.metric === 'cosine' ? 1 - r.distance : 1 / (1 + r.distance),
    }))
  }
  async remove(space, profile, generation, dim) {
    const { table } = await this.table(dim)
    await this.pool.query('DELETE FROM ' + table + ' WHERE space=$1 AND profile=$2 AND generation=$3', [
      space,
      profile,
      generation,
    ])
  }
  async close() {
    await this.pool.end()
  }
}

// A future engine implements test, put, search, remove and close. Its filters
// receive only generations already authorized by the metadata repository.
export const vectorStores = {
  pgvector: {
    label: 'PostgreSQL / pgvector',
    addressExample: 'postgresql://rag@postgres:5432/vectors',
    protocols: ['postgresql:', 'postgres:'],
    indexes: { hnsw: 'HNSW', exact: '精确检索' },
    metrics: { cosine: '余弦距离', l2: '欧氏距离' },
    validateDimension(config, dimension) {
      requireValue(config.index !== 'hnsw' || dimension <= 2000, 400, '超过 2000 维时请选择精确检索')
    },
    open: (config, secret) => new PgVectorStore(config, secret),
  },
}
// The current store shares its driver pool and prepared indexes across queries.
// A retired adapter stays alive until all requests using it have completed.
export class VectorAccess {
  constructor(factories) {
    this.factories = factories
    this.active = null
    this.tasks = new Set()
    this.closed = false
  }
  async use(config, secret, operation) {
    requireValue(!this.closed, 503, '向量存储已关闭')
    const id = JSON.stringify(config)
    let entry = this.active
    let retired
    if (entry?.id !== id) {
      const old = entry
      entry = { id, store: this.factories[config.engine].open(config, secret), users: 0 }
      this.active = entry
      if (old && !old.users) retired = old.store.close()
    }
    entry.users++
    const request = Promise.resolve(retired).then(() => operation(entry.store))
    this.tasks.add(request)
    try {
      return await request
    } catch (e) {
      if (e instanceof RagError) throw e
      throw new RagError(503, '向量存储不可用，请检查连接、扩展和读写权限')
    } finally {
      this.tasks.delete(request)
      entry.users--
      if (!entry.users && entry !== this.active) await entry.store.close()
    }
  }
  async close() {
    this.closed = true
    await Promise.allSettled(this.tasks)
    if (this.active) await this.active.store.close()
  }
}
export async function withVectors(factory, config, key, fn) {
  let store
  try {
    store = factory[config.engine].open(config, key)
    return await fn(store)
  } catch (e) {
    if (e instanceof RagError) throw e
    throw new RagError(503, '向量存储不可用，请检查连接、扩展和读写权限')
  } finally {
    if (store) await store.close()
  }
}
