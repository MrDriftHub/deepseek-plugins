import { credentialKey } from '@deepseek-ai/dsh-credentials'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import pg from 'pg'
import { scopes } from '../inspect.js'
import { names, schemaSql, platformSql, extendPlatformSql, globalIndexes, backfillActivitySql, tokenSql, tokenCounters,
  tokenDaysSql, tokenDayCounters, backfillTokenDaysSql,
  schemaVersion, replacementColumn, occurrenceColumn, hitIndex, detailExtensions } from './schema.js'

class ConnectionError extends Error {
  constructor(reason) { super(reason); this.reason = reason }
}
function ensure(ok, reason) {
  if (!ok) throw new ConnectionError(reason)
}

const connection = z.strictObject({
  address:z.string().trim().min(1).max(1600), schema:z.string().trim().regex(/^[a-zA-Z_]\w{0,62}$/),
  ssl:z.boolean(), password:z.string().max(4096).refine(s => !/[\r\n\0]/.test(s)),
})
const bootstrap = {
  name:'ui_request_diagnostics_connection',version:1,layout:'per-record',tables:{},
  global:{initial:{revision:'initial'},schema:z.object({
    revision:z.string(), space:z.uuid().optional(), database:connection.omit({password:true}).extend({secret:z.uuid(),scope:z.uuid()}).optional(),
  })},
}

function parameters(config) {
  try {
    names(config.schema)
    const u = new URL(config.address)
    const host = decodeURIComponent(u.hostname).replace(/^\[|\]$/g,'')
    const user = decodeURIComponent(u.username)
    const database = decodeURIComponent(u.pathname.slice(1))
    ensure(['postgres:','postgresql:'].includes(u.protocol) && !u.password && !u.search && !u.hash &&
      /^[\w.:-]+$/.test(host) && user && database && !/[\0\r\n/]/.test(user+database) &&
      (!u.port || Number(u.port)>0),'address')
    return {host,user,database,port:Number(u.port||5432),ssl:config.ssl?{rejectUnauthorized:true}:false}
  } catch { throw new ConnectionError('address') }
}

class Database {
  constructor(config,password) {
    this.scope = config.scope
    this.schema = config.schema
    this.tables = names(config.schema)
    this.token = randomUUID()
    this.pool = new pg.Pool({...parameters(config),password,max:5,connectionTimeoutMillis:8000,
      statement_timeout:30000,lock_timeout:5000,idleTimeoutMillis:30000,application_name:'ui-request-diagnostics'})
    this.pool.on('error',()=>{})
  }
  async transaction(operation, mode='write') {
    const client = await this.pool.connect()
    let discard = false
    const failed = () => { discard = true }
    client.on('error',failed)
    try {
      await client.query('BEGIN')
      if (mode==='write') {
        const locked = await client.query(`SELECT 1 FROM ${this.tables.meta} WHERE scope=$1 AND writer=$2 FOR SHARE`,
          [this.scope,this.token])
        ensure(locked.rowCount===1,'writer')
      }
      const result = await operation(client)
      await client.query(mode==='test' ? 'ROLLBACK':'COMMIT')
      return result
    } catch (e) {
      await client.query('ROLLBACK').catch(()=>{discard=true})
      throw e
    } finally {
      client.off('error',failed)
      client.release(discard)
    }
  }
  async prepare({test,restore,writer}) {
    await this.transaction(async client=>{
      const {schema,tables,scope,token} = this
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['ui-request-diagnostics:'+schema])
      const exists = await client.query(`SELECT 1 FROM pg_namespace WHERE nspname=$1
        AND has_schema_privilege(oid,'USAGE') AND has_schema_privilege(oid,'CREATE')`,[schema])
      ensure(exists.rowCount,'schema')
      const {activity,runtime,tokens,token_days,...account}=tables
      const existing = await client.query('SELECT t FROM unnest($1::text[]) AS a(t) WHERE to_regclass(t) IS NOT NULL',
        [Object.values(tables)])
      const present = new Set(existing.rows.map(row=>row.t))
      const addPlatform = !present.has(activity)
      if (!present.size) {
        ensure(!restore,'different')
        await client.query(schemaSql(tables))
        await client.query(`INSERT INTO ${tables.meta}(scope,version,writer) VALUES($1,$2,$3)`,[scope,schemaVersion,token])
      } else {
        ensure(Object.values(account).every(t=>present.has(t)) && present.has(activity)===present.has(runtime),'different')
        const result = await client.query(`SELECT version,writer FROM ${tables.meta} WHERE scope=$1 FOR UPDATE`,[scope])
        ensure(result.rowCount===1 && [1,2,schemaVersion].includes(result.rows[0].version),'different')
        ensure(!writer || result.rows[0].writer===writer,'writer')
        for (const table of present) {
          const allowed = await client.query(`SELECT bool_and(has_table_privilege($1,p)) AS ok
            FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) p`,[table])
          ensure(allowed.rows[0].ok,'schema')
        }
        // The test path exercises the same migration, then rolls back both DDL and metadata.
        const {version}=result.rows[0]
        if (version===1) {
          await client.query(`ALTER TABLE ${tables.patterns} ADD COLUMN ${replacementColumn}`)
        } else {
          await client.query(`SELECT replacement FROM ${tables.patterns} LIMIT 0`)
        }
        if (version<3) {
          await client.query(`ALTER TABLE ${tables.daily} ADD COLUMN ${occurrenceColumn}`)
          await client.query(hitIndex(tables.daily))
          await client.query(`UPDATE ${tables.meta} SET version=$1 WHERE scope=$2`,[schemaVersion,scope])
        } else {
          await client.query(`SELECT occurred_at FROM ${tables.daily} LIMIT 0`)
        }
        // Detail columns are additive to v3, independent of the platform tables.
        for (const {table,name,columnSql,rawSql,indexSql} of detailExtensions(tables)) {
          const {rows:[shape]}=await client.query(`SELECT
            (SELECT atttypid='jsonb'::regtype AND NOT attnotnull FROM pg_catalog.pg_attribute
              WHERE attrelid=$1::regclass AND attname='hit_details' AND NOT attisdropped) AS compatible,
            (SELECT atttypid='jsonb'::regtype AND NOT attnotnull FROM pg_catalog.pg_attribute
              WHERE attrelid=$1::regclass AND attname='raw_fields' AND NOT attisdropped) AS raw_ok,
            EXISTS(SELECT 1 FROM pg_catalog.pg_index
              WHERE indrelid=$1::regclass AND indexrelid=to_regclass($2) AND indisvalid) AS indexed`,
          [table,`"${schema}"."${name}"`])
          ensure(shape.compatible!==false && shape.raw_ok!==false,'different')
          if (shape.compatible===null) await client.query(columnSql)
          if (shape.raw_ok===null) await client.query(rawSql)
          if (!shape.indexed) await client.query(indexSql)
        }
      }
      // The new columns, indexes and backfill commit together under the schema and writer locks.
      // A second startup only validates the shape and never replays historical buckets.
      const extend=!addPlatform && (await client.query(`SELECT 1 WHERE NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid=$1::regclass
          AND attname='request_errors' AND NOT attisdropped)`,[activity])).rows.length>0
      if (addPlatform || extend) {
        await client.query(addPlatform ? platformSql(tables) : extendPlatformSql(tables))
        await client.query(globalIndexes(tables))
        if (present.size) await client.query(backfillActivitySql(tables),[scope,...scopes])
      }
      if (!addPlatform) {
        await client.query(`SELECT scope,day_no,owner_id,model,web,tools,errors,hits,reported,input_tokens,output_tokens,
          request_errors,request_ms,request_timed FROM ${activity} LIMIT 0`)
        await client.query(`SELECT scope,minute,process_cpu,process_rss,container_cpu,cpu_limit,container_memory,
          memory_limit,disk_available,disk_total,pending,dropped,failed,net_rx,net_tx,inflight,peak,latency,
          pool_total,pool_idle,pool_waiting FROM ${runtime} LIMIT 0`)
      }
      const dayKey={scope:'uuid',day_no:'integer'}
      for (const [table,create,keys,counters] of [
        [tokens,tokenSql,{...dayKey,model_name:'text'},tokenCounters],
        [token_days,tokenDaysSql,dayKey,tokenDayCounters],
      ]) {
        if (!present.has(table)) {
          await client.query(create(tables))
          continue
        }
        // Both additive tables must support atomic writes before claiming the writer.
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
      if (present.size && !present.has(token_days)) await client.query(backfillTokenDaysSql(tables),[scope])
      if (present.size && !test) await client.query(`UPDATE ${tables.meta} SET writer=$1 WHERE scope=$2`,[token,scope])
    },test?'test':'prepare')
  }
  close() { return this.pool.end() }
}

const keyFor = id => credentialKey('ui-request-diagnostics','key-'+id)
class Connections {
  constructor(domain,credentials) {
    this.domain=domain
    this.credentials=credentials
  }
  get config() { return this.domain.global.get() }
  view(editable) {
    const {revision,database} = this.config
    return {connected:!!this.db, configured:!!database, editable, revision,
      ...(editable && database ? {address:database.address,schema:database.schema,ssl:database.ssl} : {})}
  }
  async password(database) {
    const record=await this.credentials.readRecord(keyFor(database.secret))
    ensure(record?.kind==='api-key' && record.key,'password')
    return record.key
  }
  async open() {
    const {database}=this.config
    if (!database) return
    const db=new Database(database,await this.password(database))
    try {
      await db.prepare({restore:true})
      this.db=db
    } catch (e) { await db.close(); throw e }
  }
  async update(input,revision,test,check) {
    const previous=this.config.database
    ensure(revision===this.config.revision,'changed')
    parameters(input)
    const {password,...draft}=input
    draft.address=new URL(draft.address).href
    const same=previous && previous.address===draft.address && previous.schema===draft.schema
    // A saved password may only travel to its original destination and TLS mode.
    const reuse=!password && same && previous.ssl===input.ssl
    ensure(reuse || password,'password')
    const config={...draft,scope:same?previous.scope:this.config.space??randomUUID(),secret:reuse?previous.secret:randomUUID()}
    const db=new Database(config,reuse?await this.password(previous):password)
    const old=this.db
    let wrote=false
    try {
      check()
      await db.prepare({test:true,restore:!!same,writer:same?old?.token:undefined})
      if (test) return
      ensure(!previous || same,'migration')
      check()
      // Preserve the space before DDL so a failed route commit can be retried safely.
      if (!previous && !this.config.space) {
        await this.domain.global.set({...this.config,space:config.scope})
      }
      if (!reuse) {
        await this.credentials.modifyRecord(keyFor(config.secret),async()=>({kind:'api-key',key:password}))
        wrote=true
      }
      check()
      // Keep the current writer valid until the credential and route are committed.
      if (old) db.token=old.token
      await db.prepare({restore:!!same,writer:old?.token})
      check()
      await this.domain.global.set({revision:randomUUID(),space:config.scope,database:config})
      this.db=db
    } finally {
      if (this.db!==db) {
        await db.close()
        if (wrote) await this.credentials.deleteRecord(keyFor(config.secret)).catch(()=>{})
      }
    }
    if (old) await old.close().catch(()=>{})
    if (previous && !reuse) await this.credentials.deleteRecord(keyFor(previous.secret)).catch(()=>{})
  }
  async close() {
    try { await this.db?.close() } finally { await this.domain.close() }
  }
}

export { Connections, ConnectionError, bootstrap, connection }
