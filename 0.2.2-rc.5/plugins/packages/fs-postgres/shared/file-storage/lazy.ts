import { homedir } from 'node:os'
import { createHash } from 'node:crypto'
import { resolve, join } from 'node:path'
import type { BinaryFileStore, FileMetadata, FileContent, PutCondition } from './store.js'
import { StoreError } from './store.js'

/** Deployment limits for the managed execution directory. */
export interface WorkspaceStorageOptions {
  workspaceRoot?: string
  workspaceId?: string
  syncIntervalMs?: number
  maxSyncFileBytes?: number
  maxSyncEntries?: number
}
/** Available provider; constructing it does not open a database connection or touch a bucket. */
export class LazyFileStore implements BinaryFileStore {
  readonly workspaceRoot: string
  readonly stateDirectory: string
  readonly workspaceId: string
  readonly syncIntervalMs: number
  readonly maxSyncFileBytes: number
  readonly maxSyncEntries: number
  private instance?: Promise<BinaryFileStore>
  private closed = false
  private closing?: Promise<void>
  private readonly drains = new Set<() => Promise<void>>()
  constructor(readonly provider: string, readonly namespace: string, readonly options: WorkspaceStorageOptions,
    private readonly factory: () => BinaryFileStore | Promise<BinaryFileStore>) {
    const home=resolve(process.env.DSH_HOME ?? join(homedir(),'.dsh'))
    this.workspaceId=options.workspaceId ?? 'workspace'
    this.workspaceRoot=resolve(options.workspaceRoot ?? join(home,'workspaces',provider,namespace))
    const location = createHash('sha256').update(this.workspaceRoot).digest('hex').slice(0,16)
    this.stateDirectory=join(home,'.cache','file-storage',provider,namespace,this.workspaceId+'-'+location)
    this.syncIntervalMs=options.syncIntervalMs ?? 2000
    this.maxSyncFileBytes=options.maxSyncFileBytes ?? 256*1024*1024
    this.maxSyncEntries=options.maxSyncEntries ?? 10000
  }
  get connected(): boolean { return this.instance !== undefined && !this.closed }
  private connection(): Promise<BinaryFileStore> {
    if(this.closed) return Promise.reject(new StoreError('File provider is closed.','IO_ERROR'))
    return this.instance ??= Promise.resolve().then(this.factory).then(async store=>{
      try {await store.ready;return store} catch(error){await store.close().catch(()=>{});throw error}
    }).catch(error=>{this.instance=undefined;throw error})
  }
  get ready(): Promise<void> { return this.connection().then(()=>{}) }
  async head(key:string,signal?:AbortSignal):Promise<FileMetadata|undefined>{return(await this.connection()).head(key,signal)}
  async get(key:string,maxBytes:number,signal?:AbortSignal):Promise<FileContent|undefined>{return(await this.connection()).get(key,maxBytes,signal)}
  async readRange(key:string,range:{offset:number;length:number},signal?:AbortSignal):Promise<Uint8Array|undefined>{return(await this.connection()).readRange(key,range,signal)}
  async list(prefix:string,signal?:AbortSignal):Promise<FileMetadata[]>{return(await this.connection()).list(prefix,signal)}
  async put(key:string,bytes:Uint8Array,condition?:PutCondition,signal?:AbortSignal):Promise<FileMetadata>{return(await this.connection()).put(key,bytes,condition,signal)}
  async delete(key:string,version:string,signal?:AbortSignal):Promise<void>{return(await this.connection()).delete(key,version,signal)}
  registerDrain(drain:()=>Promise<void>):()=>void{this.drains.add(drain);return()=>{this.drains.delete(drain)}}
  close():Promise<void>{return this.closing ??= (async()=>{
    const results=await Promise.allSettled([...this.drains].map(drain=>drain()))
    this.closed=true
    const store=await this.instance?.catch(()=>undefined)
    await store?.close()
    const failures=results.filter(r=>r.status==='rejected').map(r=>r.reason)
    if(failures.length)throw new AggregateError(failures,'File provider could not finish pending saves.')
  })()}
}

/** Keep platform attachment operations under the business persistence lease. */
export function withPersistenceOwnership(store: LazyFileStore, owner: { ready: Promise<void>; assertActive(): void }): BinaryFileStore & Pick<LazyFileStore, 'registerDrain'> {
  return {
    get ready() {
      return owner.ready.then(() => {
        owner.assertActive()
        return store.ready
      })
    },
    head: (...args) => { owner.assertActive(); return store.head(...args) },
    get: (...args) => { owner.assertActive(); return store.get(...args) },
    readRange: (...args) => { owner.assertActive(); return store.readRange(...args) },
    list: (...args) => { owner.assertActive(); return store.list(...args) },
    put: (...args) => { owner.assertActive(); return store.put(...args) },
    delete: (...args) => { owner.assertActive(); return store.delete(...args) },
    close: () => store.close(),
    registerDrain: drain => store.registerDrain(drain),
  }
}
