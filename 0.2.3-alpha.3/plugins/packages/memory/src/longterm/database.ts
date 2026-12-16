import pg from 'pg'
import { randomUUID } from 'node:crypto'
import {
  defaults,
  policy,
  day,
  type Preferences,
  type Policy,
  type Source,
  type Item,
  type Candidate,
  type Version,
  type Recall,
} from './types.ts'

export class Rejected extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}
export function requireThat(test: unknown, status = 403, message = '无权访问此记录'): asserts test {
  if (!test) throw new Rejected(status, message)
}
export const conflict = (test: unknown) => requireThat(test, 409, '记录已发生变化，请刷新后重试')
type Records = {
  items: Omit<Item, 'sources'>
  versions: Version
  sources: Source & { item: string }
  preferences: { revision: number; value: Preferences; temporary: string[]; lastRun?: number }
  policies: { revision: number; value: Policy }
  recalls: Recall
  candidates: Candidate
  jobs: {
    session: string
    seq: number
    end: number
    route: { model: string; provider: string }
    due: number
    attempts: number
    state: string
  }
}
const tables = [
  'items',
  'sources',
  'versions',
  'candidates',
  'recalls',
  'preferences',
  'policies',
  'jobs',
] as const
type Table = keyof Records
type Guard = () => void

// The deployment owns the connection. No browser or model can supply SQL identifiers,
// change the destination, read the connection string or nominate another account.
export class Database {
  readonly namespace = process.env.DSH_PERSISTENCE_POSTGRES_NAMESPACE?.trim() || 'web'
  readonly schema = process.env.DSH_PERSISTENCE_POSTGRES_SCHEMA?.trim() || 'dsh'
  private readonly uri = process.env.DSH_PERSISTENCE_POSTGRES_URL?.trim()
  private pool?: pg.Pool
  private preparing?: Promise<void>
  private ready = false
  private retryAfter = 0
  private stopped = false
  view(admin: boolean) {
    const state = { connected: this.ready, configured: !!this.uri }
    if (!admin || !this.uri) return state
    try {
      const url = new URL(this.uri)
      return {
        ...state,
        address: url.host + url.pathname,
        schema: this.schema,
        namespace: this.namespace,
        tls: url.searchParams.get('sslmode') || '沿用服务配置',
      }
    } catch {
      return state
    }
  }
  async open(force = false) {
    if (!this.uri || this.stopped || this.ready || (!force && Date.now() < this.retryAfter)) return
    if (!this.preparing)
      this.preparing = this.initialize()
        .catch(() => {
          this.unavailable()
        })
        .finally(() => {
          this.preparing = undefined
        })
    await this.preparing
  }
  private unavailable() {
    this.ready = false
    this.retryAfter = Date.now() + 15000
  }
  private async initialize() {
    if (!/^[a-z_][a-z0-9_-]{0,62}$/.test(this.schema)) throw Error('schema')
    if (!this.pool) {
      this.pool = new pg.Pool({
        connectionString: this.uri,
        application_name: 'dsh-memory',
        max: 4,
        statement_timeout: 3500,
        connectionTimeoutMillis: 1600,
        idleTimeoutMillis: 15000,
      })
      this.pool.on('error', () => this.unavailable())
    }
    const client = await this.pool.connect()
    try {
      await client.query('BEGIN')
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['memory:' + this.schema])
      for (const t of tables) {
        const name = '"' + this.schema + '".memory_' + t
        await client.query(
          'CREATE TABLE IF NOT EXISTS ' +
            name +
            ' (namespace text NOT NULL,owner_id text NOT NULL,key text NOT NULL,data jsonb NOT NULL,PRIMARY KEY(namespace,owner_id,key))',
        )
        await client.query('SELECT namespace,owner_id,key,data FROM ' + name + ' LIMIT 0')
      }
      await client.query(`CREATE INDEX IF NOT EXISTS memory_recalls_session_time ON "${this.schema}".memory_recalls
        (namespace, owner_id, (data->>'session'), ((data->>'time')::bigint) DESC)`)
      await client.query('COMMIT')
      this.ready = true
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {})
      throw err
    } finally {
      client.release()
    }
  }
  async close() {
    if (this.stopped) return
    this.stopped = true
    await this.preparing
    await this.pool?.end()
  }
  async run<T>(owner: string, guard: Guard, fn: (tx: Transaction) => Promise<T>, admin = false): Promise<T> {
    guard()
    await this.open()
    requireThat(this.ready && this.pool && owner, 503, '长期记忆库未连接')
    const client = await this.pool.connect().catch(() => {
      this.unavailable()
      throw new Rejected(503, '长期记忆库不可用')
    })
    try {
      await client.query('BEGIN')
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        JSON.stringify([this.namespace, admin ? '' : owner]),
      ])
      guard()
      const tx = new Transaction(client, this.schema, this.namespace, owner, admin)
      const result = await fn(tx)
      guard()
      await client.query('COMMIT')
      guard()
      return result
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {})
      if (err instanceof pg.DatabaseError && /^(08|42|57)/.test(err.code ?? '')) this.unavailable()
      throw err
    } finally {
      client.release()
    }
  }
  async owners() {
    if (!this.pool || !this.ready) return []
    const sql = ['items', 'preferences', 'jobs', 'candidates', 'recalls'].map(
      (t) => 'SELECT DISTINCT owner_id FROM "' + this.schema + '".memory_' + t + ' WHERE namespace=$1',
    )
    return (await this.pool.query<{ owner_id: string }>(sql.join(' UNION '), [this.namespace])).rows.map(
      (x) => x.owner_id,
    )
  }
}

export class Transaction {
  constructor(
    private client: pg.PoolClient,
    private schema: string,
    private namespace: string,
    readonly owner: string,
    private admin: boolean,
  ) {}
  private async query<T extends Table>(table: T, sql: string, params: unknown[] = []) {
    const owner = table === 'policies' ? '' : this.owner
    const name = '"' + this.schema + '".memory_' + table
    return (
      await this.client.query<{ key: string; data: Records[T] }>(sql.replace('$table', name), [
        this.namespace,
        owner,
        ...params,
      ])
    ).rows
  }
  async all<T extends Table>(t: T) {
    return (await this.query(t, 'SELECT key,data FROM $table WHERE namespace=$1 AND owner_id=$2')).map(
      (x) => x.data,
    )
  }
  async get<T extends Table>(t: T, id: string): Promise<Records[T] | undefined> {
    return (await this.query(t, 'SELECT data FROM $table WHERE namespace=$1 AND owner_id=$2 AND key=$3', [id]))[0]
      ?.data
  }
  async set<T extends Table>(t: T, id: string, value: Records[T]) {
    requireThat(t !== 'policies' || this.admin)
    await this.query(
      t,
      'INSERT INTO $table(namespace,owner_id,key,data) VALUES($1,$2,$3,$4) ON CONFLICT(namespace,owner_id,key) DO UPDATE SET data=excluded.data',
      [id, value],
    )
  }
  async remove(t: Table, id: string) {
    requireThat(t !== 'policies')
    await this.query(t, 'DELETE FROM $table WHERE namespace=$1 AND owner_id=$2 AND key=$3', [id])
  }
  async prefs() {
    return (await this.get('preferences', 'self')) ?? { revision: 0, value: defaults, temporary: [] as string[] }
  }
  async config() {
    return (await this.get('policies', 'site')) ?? { revision: 0, value: policy }
  }
  async list() {
    const sources = await this.all('sources')
    return (await this.all('items')).map((x) => ({
      ...x,
      sources: sources.filter((s) => s.item === x.id).map(({ item, ...s }) => s),
    }))
  }
  async save(x: Item, action: string) {
    const { sources, ...item } = x
    await this.set('items', x.id, item)
    for (const source of sources)
      await this.set('sources', JSON.stringify([x.id, source.session, source.seq]), { item: x.id, ...source })
    await this.set('versions', x.id + '/' + x.revision, {
      id: x.id,
      revision: x.revision,
      time: x.updated,
      action,
      text: x.text,
    })
    await this.query(
      'candidates',
      "DELETE FROM $table WHERE namespace=$1 AND owner_id=$2 AND (data->>'target'=$3 OR data->>'duplicate'=$3)",
      [x.id],
    )
  }
  async cancelSession(session: string) {
    await this.query(
      'jobs',
      "DELETE FROM $table WHERE namespace=$1 AND owner_id=$2 AND data->>'session'=$3 AND data->>'state' NOT IN ('done','failed')",
      [session],
    )
  }
  async purgeSource(session: string) {
    await this.query(
      'candidates',
      "DELETE FROM $table WHERE namespace=$1 AND owner_id=$2 AND data->'source'->>'session'=$3",
      [session],
    )
    for (const t of ['recalls', 'jobs'] as const)
      await this.query(t, "DELETE FROM $table WHERE namespace=$1 AND owner_id=$2 AND data->>'session'=$3", [
        session,
      ])
    const pref = await this.prefs()
    if (pref.temporary.includes(session))
      await this.set('preferences', 'self', { ...pref, temporary: pref.temporary.filter((x) => x !== session) })
  }
  async erase(id: string) {
    await this.remove('items', id)
    for (const [table, field] of [
      ['versions', 'id'],
      ['sources', 'item'],
    ] as const)
      await this.query(
        table,
        "DELETE FROM $table WHERE namespace=$1 AND owner_id=$2 AND data->>'" + field + "'=$3",
        [id],
      )
    await this.query(
      'candidates',
      "DELETE FROM $table WHERE namespace=$1 AND owner_id=$2 AND (data->>'target'=$3 OR data->>'duplicate'=$3)",
      [id],
    )
  }
  async clean(p: Policy) {
    for (const [t, field, days] of [
      ['recalls', 'time', p.history],
      ['candidates', 'created', p.grace],
    ] as const)
      await this.query(
        t,
        "DELETE FROM $table WHERE namespace=$1 AND owner_id=$2 AND (data->>'" + field + "')::bigint < $3",
        [Date.now() - day * days],
      )
    await this.query(
      'jobs',
      "DELETE FROM $table WHERE namespace=$1 AND owner_id=$2 AND data->>'state' IN ('done','failed') AND (data->>'due')::bigint < $3",
      [Date.now() - day * 7],
    )
  }
  async recent(session: string) {
    return (
      await this.query(
        'recalls',
        "SELECT data FROM $table WHERE namespace=$1 AND owner_id=$2 AND data->>'session'=$3 ORDER BY (data->>'time')::bigint DESC LIMIT 30",
        [session],
      )
    ).map((x) => x.data)
  }
  async record(r: Recall) {
    await this.set('recalls', randomUUID(), r)
    for (const hit of r.hits) {
      const x = await this.get('items', hit.id)
      if (x?.revision === hit.revision) await this.set('items', x.id, { ...x, used: r.time })
    }
  }
}
