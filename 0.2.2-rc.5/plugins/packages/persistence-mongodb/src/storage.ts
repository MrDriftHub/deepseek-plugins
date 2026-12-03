import type { Context } from '@deepseek-ai/cordis'
import { StorageError, UNIT_NAME_RE, storageBackendServiceKey } from '@deepseek-ai/dsh-storage'
import type { KvFacet, KvUnit, KvUnitDescriptor, StorageBackend } from '@deepseek-ai/dsh-storage'
import type { ClientSession } from 'mongodb'
import { MongoDatabase, UnknownCommitError } from './database.js'
import { identity, readBlob, writeBlob, deleteBlob } from './blob.js'
import type { BlobReference } from './blob.js'

interface UnitDocument {_id:string;namespace:string;name:string;version:number}
interface RecordDocument {_id:string;namespace:string;unit:string;table:string;keyHash:string;blob:BlobReference}
interface GlobalDocument {_id:string;namespace:string;unit:string;blob:BlobReference}

export const name='storage-mongodb'
export const inject=['storage','mongodbPersistence']

export class MongoStorageBackend implements StorageBackend {
  readonly ready:Promise<void>
  readonly kv:KvFacet={open:descriptor=>this.open(descriptor)}
  private readonly units=new Map<string,Promise<MongoKvUnit>>()
  private closing?:Promise<void>
  private failure?:StorageError
  constructor(readonly database:MongoDatabase){this.ready=database.ready;void this.ready.catch(()=>{})}
  assertUsable():void {if(this.failure)throw this.failure;try{this.database.assertActive()}catch(cause){throw this.failure??=new StorageError('unknown-state','MongoDB namespace ownership is unavailable; reopen the provider.',{cause})}}
  async transaction<T>(operation:(session:ClientSession)=>Promise<T>,readOnly=false):Promise<T>{
    this.assertUsable()
    try{return await this.database.transaction(operation,readOnly)}
    catch(error){if(error instanceof UnknownCommitError)throw this.failure??=new StorageError('unknown-state','MongoDB KV commit outcome is unknown; reopen and inspect persisted state.',{cause:error});throw error}
  }
  private open(descriptor:KvUnitDescriptor):Promise<KvUnit>{
    try{
      if(this.closing)throw new StorageError('closed','MongoDB KV backend is closed.')
      if(!UNIT_NAME_RE.test(descriptor.name)||descriptor.tables.some(table=>!UNIT_NAME_RE.test(table)))throw new Error('Invalid KV unit or table name.')
      if(!Number.isSafeInteger(descriptor.version)||descriptor.version<0)throw new Error('Invalid KV version.')
      if(this.units.has(descriptor.name))throw new Error(`KV unit '${descriptor.name}' is already open`)
      const pending=this.materialize(descriptor)
      this.units.set(descriptor.name,pending)
      void pending.catch(()=>{this.units.delete(descriptor.name)})
      return pending
    }catch(error){return Promise.reject(error)}
  }
  private async materialize(descriptor:KvUnitDescriptor):Promise<MongoKvUnit>{
    await this.ready
    if(this.closing)throw new StorageError('closed','MongoDB KV backend is closed.')
    await this.transaction(async session=>{
      const collection=this.database.collection<UnitDocument>('_dsh_kv_units')
      const key=identity(this.database.namespace,descriptor.name)
      await collection.updateOne({_id:key},{$setOnInsert:{namespace:this.database.namespace,name:descriptor.name,version:descriptor.version}},{upsert:true,session})
      const stored=await collection.findOne({_id:key},{session})
      checkVersion(descriptor,stored)
    })
    if(this.closing)throw new StorageError('closed','MongoDB KV backend is closed.')
    return new MongoKvUnit(this,descriptor,()=>{this.units.delete(descriptor.name)})
  }
  close():Promise<void>{return this.closing??=(async()=>{await Promise.allSettled([...this.units.values()].map(async unit=>(await unit).close()))})()}
}

class MongoKvUnit implements KvUnit {
  private readonly operations=new Set<Promise<unknown>>()
  private closing?:Promise<void>
  private readonly db:MongoDatabase
  constructor(private readonly backend:MongoStorageBackend,private readonly descriptor:KvUnitDescriptor,private readonly onClose:()=>void){this.db=backend.database}
  loadAll():Promise<{tables:Record<string,Record<string,unknown>>;global:unknown}>{
    return this.run(()=>this.backend.transaction(async session=>{
      await this.unit(session)
      const tables:Record<string,Record<string,unknown>>={}
      for(const table of this.descriptor.tables)tables[table]=Object.create(null) as Record<string,unknown>
      const records=await this.db.collection<RecordDocument>('_dsh_kv_records').find({namespace:this.db.namespace,unit:this.descriptor.name,table:{$in:[...this.descriptor.tables]}},{session}).toArray()
      for(const record of records){
        let payload:unknown
        try{payload=await readBlob(this.db,record.blob,session)}catch(cause){throw new StorageError('malformed-medium','Invalid MongoDB KV record payload.',{cause})}
        if(typeof payload!=='object'||payload===null||!('key' in payload)||typeof payload.key!=='string'||!('value' in payload)||record._id!==identity(this.db.namespace,this.descriptor.name,record.table,payload.key))throw new StorageError('malformed-medium','MongoDB KV record identity is invalid.')
        tables[record.table]![payload.key]=payload.value
      }
      let global:unknown=null
      if(this.descriptor.hasGlobal){
        const row=await this.db.collection<GlobalDocument>('_dsh_kv_globals').findOne({_id:identity(this.db.namespace,this.descriptor.name)},{session})
        if(row)try{global=await readBlob(this.db,row.blob,session)}catch(cause){throw new StorageError('malformed-medium','Invalid MongoDB KV global payload.',{cause})}
      }
      return{tables,global}
    },true))
  }
  putRecord(table:string,key:string,value:unknown):Promise<void>{return this.run(async()=>{
    this.requireTable(table);this.requireKey(key)
    const snapshot=clone({key,value})
    await this.write(async session=>{
      const collection=this.db.collection<RecordDocument>('_dsh_kv_records')
      const id=identity(this.db.namespace,this.descriptor.name,table,key)
      const old=await collection.findOne({_id:id},{session})
      if(old){const payload=await readBlob(this.db,old.blob,session);if(typeof payload!=='object'||payload===null||!('key'in payload)||payload.key!==key)throw new StorageError('malformed-medium','MongoDB KV key digest collision.')}
      const blob=await writeBlob(this.db,snapshot,session)
      await collection.replaceOne({_id:id},{namespace:this.db.namespace,unit:this.descriptor.name,table,keyHash:identity(key),blob},{upsert:true,session})
      if(old)await deleteBlob(this.db,old.blob,session)
      return true
    })
  })}
  deleteRecord(table:string,key:string):Promise<void>{return this.deleteRecords(table,[key])}
  deleteRecords(table:string,keys:readonly string[]):Promise<void>{return this.run(async()=>{
    this.requireTable(table);for(const key of keys)this.requireKey(key)
    if(!keys.length)return
    await this.write(async session=>{
      const collection=this.db.collection<RecordDocument>('_dsh_kv_records')
      let changed=false
      for(const key of new Set(keys)){
        const id=identity(this.db.namespace,this.descriptor.name,table,key)
        const old=await collection.findOne({_id:id},{session})
        if(!old)continue
        const payload=await readBlob(this.db,old.blob,session)
        if(typeof payload!=='object'||payload===null||!('key'in payload)||payload.key!==key)throw new StorageError('malformed-medium','MongoDB KV key digest collision.')
        await collection.deleteOne({_id:id},{session});await deleteBlob(this.db,old.blob,session);changed=true
      }
      return changed
    })
  })}
  setGlobal(value:unknown):Promise<void>{return this.run(async()=>{
    if(!this.descriptor.hasGlobal)throw new Error('KV unit declared no global slot.')
    const snapshot=clone(value)
    await this.write(async session=>{
      const collection=this.db.collection<GlobalDocument>('_dsh_kv_globals'),id=identity(this.db.namespace,this.descriptor.name)
      const old=await collection.findOne({_id:id},{session}),blob=await writeBlob(this.db,snapshot,session)
      await collection.replaceOne({_id:id},{namespace:this.db.namespace,unit:this.descriptor.name,blob},{upsert:true,session})
      if(old)await deleteBlob(this.db,old.blob,session)
      return true
    })
  })}
  private async unit(session:ClientSession):Promise<void>{checkVersion(this.descriptor,await this.db.collection<UnitDocument>('_dsh_kv_units').findOne({_id:identity(this.db.namespace,this.descriptor.name)},{session}))}
  private write(operation:(session:ClientSession)=>Promise<boolean>):Promise<void>{return this.backend.transaction(async session=>{
    await this.unit(session)
    if(await operation(session))await this.db.collection<UnitDocument>('_dsh_kv_units').updateOne({_id:identity(this.db.namespace,this.descriptor.name)},{$set:{version:this.descriptor.version}},{session})
  })}
  private run<T>(operation:()=>Promise<T>):Promise<T>{
    if(this.closing)return Promise.reject(new StorageError('closed','MongoDB KV unit is closed.'))
    let pending:Promise<T>
    try{this.backend.assertUsable();pending=operation().then(value=>{this.backend.assertUsable();return value})}catch(error){return Promise.reject(error)}
    this.operations.add(pending);void pending.then(()=>this.operations.delete(pending),()=>this.operations.delete(pending));return pending
  }
  close():Promise<void>{return this.closing??=(async()=>{await Promise.allSettled([...this.operations]);this.onClose()})()}
  private requireTable(table:string):void{if(!this.descriptor.tables.includes(table))throw new Error(`KV unit declared no table '${table}'`)}
  private requireKey(key:string):void{if(this.descriptor.layout==='per-record'&&!/^[a-zA-Z0-9_-]+$/.test(key))throw new Error('Invalid per-record key.')}
}
function clone(value:unknown):unknown{const text=JSON.stringify(value);if(text===undefined)throw new TypeError('KV values must be JSON serializable.');return JSON.parse(text)}
function checkVersion(descriptor:KvUnitDescriptor,unit:UnitDocument|null):void{
  if(!unit||unit.name!==descriptor.name||!Number.isSafeInteger(unit.version)||unit.version<0)throw new StorageError('malformed-medium','Invalid MongoDB KV unit metadata.')
  if(unit.version!==descriptor.version&&!descriptor.compatibleVersions?.includes(unit.version))throw new StorageError('version-mismatch',`KV unit has version ${unit.version}, incompatible with requested version ${descriptor.version}`)
}
export function apply(ctx:Context):void{
  const backend=new MongoStorageBackend(ctx.mongodbPersistence)
  ctx.effect(()=>{const unregister=ctx.storage.backend.register('mongodb',backend),drain=ctx.mongodbPersistence.registerDrain(()=>backend.close());return async()=>{unregister();try{await backend.close()}finally{drain()}}},'storage-mongodb.registerBackend')
  ctx.provide(storageBackendServiceKey('mongodb'),backend)
}
