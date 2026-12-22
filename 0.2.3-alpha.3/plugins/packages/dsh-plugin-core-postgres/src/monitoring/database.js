import { prepareReceipts } from './receipts.js'
import { prepareAudit } from './audit.js'
import { randomUUID } from 'node:crypto'
import { names, schemaSql, platformSql, globalIndexes, tokenSql, tokenCounters,
  tokenDaysSql, tokenDayCounters, schemaVersion, detailExtensions } from './schema.js'

class ConnectionError extends Error {
  constructor(reason) { super(reason); this.name='MonitoringStorageError'; this.reason = reason }
}
function ensure(ok, reason) {
  if (!ok) throw new ConnectionError(reason)
}

export class Database {
  constructor(source, scope) {
    this.source = source
    this.scope = scope
    this.schema = source.schema
    this.tables = names(source.schema)
    this.token = randomUUID()
    this.closed = false
    this.pool = {query: (...args) => {
      ensure(!this.closed, 'closed')
      // Monitor reads still retry once but cannot emit their own monitoring events.
      return source.read(pool => pool.query(...args), undefined, { monitor: false })
    }}
  }
  transaction(operation) {
    ensure(!this.closed, 'closed')
    return this.source.transaction(async client => {
      const locked = await client.query(`SELECT 1 FROM ${this.tables.meta} WHERE scope=$1 AND writer=$2 FOR SHARE`,
        [this.scope,this.token])
      ensure(locked.rowCount===1,'writer')
      return operation(client)
    })
  }
  async prepare() {
    await this.source.transaction(async client => {
      const {schema,tables,scope,token} = this
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['ui-request-diagnostics:'+schema])
      const exists = await client.query(`SELECT 1 FROM pg_namespace WHERE nspname=$1
        AND has_schema_privilege(oid,'USAGE') AND has_schema_privilege(oid,'CREATE')`,[schema])
      ensure(exists.rowCount,'schema')
      const {activity,runtime,tokens,token_days}=tables
      const existing = await client.query('SELECT t FROM unnest($1::text[]) AS a(t) WHERE to_regclass(t) IS NOT NULL',
        [Object.values(tables)])
      const present = new Set(existing.rows.map(row=>row.t))
      if (!present.size) {
        await client.query(schemaSql(tables))
        await client.query(platformSql(tables))
        await client.query(globalIndexes(tables))
        await client.query(tokenSql(tables))
        await client.query(tokenDaysSql(tables))
        await client.query(`INSERT INTO ${tables.meta}(scope,version,writer) VALUES($1,$2,$3)`,[scope,schemaVersion,token])
      } else {
        ensure(present.size===Object.keys(tables).length,'different')
        const mismatch = await client.query(`SELECT 1 FROM ${tables.meta} WHERE version<>$1 LIMIT 1`,[schemaVersion])
        ensure(!mismatch.rowCount,'different')
        await client.query(`INSERT INTO ${tables.meta}(scope,version,writer) VALUES($1,$2,$3)
          ON CONFLICT (scope) DO NOTHING`,[scope,schemaVersion,token])
        const result = await client.query(`SELECT version,writer FROM ${tables.meta} WHERE scope=$1 FOR UPDATE`,[scope])
        ensure(result.rowCount===1 && result.rows[0].version===schemaVersion,'different')
        for (const table of present) {
          const allowed = await client.query(`SELECT bool_and(has_table_privilege($1,p)) AS ok
            FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) p`,[table])
          ensure(allowed.rows[0].ok,'schema')
        }
        await client.query(`SELECT occurred_at FROM ${tables.daily} LIMIT 0`)
        for (const {table,name} of detailExtensions(tables)) {
          const {rows:[shape]}=await client.query(`SELECT
            (SELECT atttypid='jsonb'::regtype AND NOT attnotnull FROM pg_catalog.pg_attribute
              WHERE attrelid=$1::regclass AND attname='hit_details' AND NOT attisdropped) AS compatible,
            (SELECT atttypid='jsonb'::regtype AND NOT attnotnull FROM pg_catalog.pg_attribute
              WHERE attrelid=$1::regclass AND attname='raw_fields' AND NOT attisdropped) AS raw_ok,
            EXISTS(SELECT 1 FROM pg_catalog.pg_index
              WHERE indrelid=$1::regclass AND indexrelid=to_regclass($2) AND indisvalid) AS indexed`,
          [table,`"${schema}"."${name}"`])
          ensure(shape.compatible && shape.raw_ok && shape.indexed,'different')
        }
        await client.query(`SELECT scope,day_no,owner_id,model,web,tools,errors,hits,reported,input_tokens,output_tokens,
          request_errors,request_ms,request_timed FROM ${activity} LIMIT 0`)
        await client.query(`SELECT scope,minute,process_cpu,process_rss,container_cpu,cpu_limit,container_memory,
          memory_limit,disk_available,disk_total,pending,dropped,failed,net_rx,net_tx,inflight,peak,latency,
          pool_total,pool_idle,pool_waiting FROM ${runtime} LIMIT 0`)
      }
      const dayKey={scope:'uuid',day_no:'integer'}
      for (const [table,keys,counters] of [
        [tokens,{...dayKey,model_name:'text'},tokenCounters],
        [token_days,dayKey,tokenDayCounters],
      ]) {
        const {rows}=await client.query(`SELECT a.attname,a.atttypid::regtype::text AS type,
            a.attnum=ANY(p.conkey) AS key
          FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_constraint p ON p.conrelid=a.attrelid
          WHERE a.attrelid=$1::regclass AND p.contype='p' AND NOT p.condeferrable
            AND a.attnum>0 AND a.attnotnull AND NOT a.attisdropped`,[table])
        const columns=new Map(rows.map(c=>[c.attname,c.type]))
        ensure(rows.filter(c=>c.key).length===Object.keys(keys).length &&
          Object.entries(keys).every(([name,type])=>rows.some(c=>c.key && c.attname===name && c.type===type)) &&
          counters.every(name=>columns.get(name)==='bigint'),'different')
      }
      await prepareReceipts(client,this)
      await prepareAudit(client,this)
      if (present.size) await client.query(`UPDATE ${tables.meta} SET writer=$1 WHERE scope=$2`,[token,scope])
    })
  }
  async close() { this.closed = true }
}
