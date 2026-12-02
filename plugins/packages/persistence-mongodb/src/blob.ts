import { createHash, randomUUID } from 'node:crypto'
import type { ClientSession } from 'mongodb'
import type { MongoDatabase } from './database.js'

export interface BlobReference { ref:string;count:number;hash:string }
interface Chunk {_id:string;namespace:string;ref:string;part:number;data:string}
const CHUNK_BYTES = 1024 * 1024
export function identity(...parts: readonly unknown[]): string { return createHash('sha256').update(JSON.stringify(parts)).digest('hex') }

/** JSON bytes are split before BSON storage, including single events larger than 16 MiB. */
export async function writeBlob(db:MongoDatabase,value:unknown,session:ClientSession):Promise<BlobReference> {
  const json=JSON.stringify(value)
  if(json===undefined) throw new TypeError('Persistence values must be JSON serializable.')
  const bytes=Buffer.from(json,'utf8')
  const reference={ref:randomUUID(),count:Math.max(1,Math.ceil(bytes.length/CHUNK_BYTES)),hash:createHash('sha256').update(bytes).digest('hex')}
  const collection=db.collection<Chunk>('_dsh_blob_chunks')
  for(let part=0;part<reference.count;part++) {
    await collection.insertOne({_id:identity(db.namespace,reference.ref,part),namespace:db.namespace,ref:reference.ref,part,data:bytes.subarray(part*CHUNK_BYTES,(part+1)*CHUNK_BYTES).toString('base64')},{session})
  }
  return reference
}

export async function readBlob(db:MongoDatabase,reference:BlobReference,session?:ClientSession):Promise<unknown> {
  if(!reference || typeof reference.ref!=='string' || !Number.isSafeInteger(reference.count) || reference.count<1 || !/^[a-f0-9]{64}$/.test(reference.hash)) throw new Error('Invalid MongoDB blob reference.')
  const chunks=await db.collection<Chunk>('_dsh_blob_chunks').find({namespace:db.namespace,ref:reference.ref},{session}).sort({part:1}).toArray()
  if(chunks.length!==reference.count || chunks.some((chunk,index)=>chunk.part!==index || typeof chunk.data!=='string')) throw new Error('MongoDB persistence payload chunks are incomplete.')
  const bytes=Buffer.concat(chunks.map(chunk=>Buffer.from(chunk.data,'base64')))
  if(createHash('sha256').update(bytes).digest('hex')!==reference.hash) throw new Error('MongoDB persistence payload checksum mismatch.')
  return JSON.parse(bytes.toString('utf8'))
}

export async function deleteBlob(db:MongoDatabase,reference:BlobReference,session:ClientSession):Promise<void> {
  await db.collection<Chunk>('_dsh_blob_chunks').deleteMany({namespace:db.namespace,ref:reference.ref},{session})
}
