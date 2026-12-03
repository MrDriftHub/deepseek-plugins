import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readFile, writeFile, rename, readdir, lstat, stat, chmod, unlink, rmdir, open, realpath } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import { resolve, join, relative, isAbsolute, dirname, sep } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import { SandboxedFileSystem } from '@deepseek-ai/dsh-fs-sandbox'
import { FsError } from '@deepseek-ai/dsh-fs'
import type { FsTarget, FsVersion, FsWriteIntent, FsWriteOutcome, FsEditRequest, FsEditOutcome, FsDeleteOutcome, FsMoveOutcome } from '@deepseek-ai/dsh-fs'
import type { SandboxExecutionPolicy } from '@deepseek-ai/dsh-sandbox'
import type { PatchHunk } from '@deepseek-ai/dsh-fs-patch'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-agent'
import { watch, type FSWatcher } from 'chokidar'
import { StoreError, validateKey } from './store.js'
import type { BinaryFileStore, FileMetadata } from './store.js'

interface Basis { version: string; hash: string; mode: number; kind: 'file' | 'directory' }
interface LocalEntry { path: string; hash: string; mode: number; kind: 'file' | 'directory'; stable: boolean; size: number }
interface State { version: 1; root: string; provider: string; workspaceId: string; remoteId: string; entries: Record<string, Basis> }
export interface ManagedFileSystemOptions {
  provider: string
  workspaceRoot: string
  stateDirectory: string
  workspaceId?: string
  syncIntervalMs?: number
  maxSyncFileBytes?: number
  maxSyncEntries?: number
}
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const normalizedHash = (contentHash: string, mode: number, kind: string) => `${kind}:${mode}:${contentHash}`
function beneath(root: string, path: string): boolean {
  const tail = relative(root, path)
  return tail === '' || (!isAbsolute(tail) && tail !== '..' && !tail.startsWith('..' + sep))
}
function failure(error: unknown): FsError {
  if (error instanceof FsError) return error
  if (error instanceof StoreError && error.code === 'CONFLICT') return new FsError('Remote file changed; the local version is retained. Resolve the conflict before retrying.', 'FS_STALE_VERSION')
  if (error instanceof StoreError && error.code === 'TOO_LARGE') return new FsError('File exceeds the configured storage limit; local changes are retained.', 'FS_TOO_LARGE')
  return new FsError('Remote file save or recovery failed; local changes are retained.', 'FS_IO_ERROR', { cause: error })
}
function frame(bytes: Uint8Array, mode: number, kind: 'file' | 'directory'): Buffer {
  const header = Buffer.alloc(11)
  header.write(kind === 'file' ? 'DSHWS1\0' : 'DSHWD1\0', 'ascii')
  header.writeUInt32BE(mode, 7)
  return Buffer.concat([header, bytes])
}
function decode(bytes: Uint8Array): { content: Buffer; mode: number; kind: 'file' | 'directory'; hash: string } {
  const buffer = Buffer.from(bytes)
  const magic = buffer.subarray(0, 7).toString('ascii')
  if (buffer.length < 11 || !['DSHWS1\0','DSHWD1\0'].includes(magic) || buffer.readUInt32BE(7) > 0o777) throw new FsError('Remote workspace object has an unsupported format.', 'FS_IO_ERROR')
  const kind = magic === 'DSHWS1\0' ? 'file' : 'directory', content = buffer.subarray(11), mode = buffer.readUInt32BE(7)
  if (kind === 'directory' && content.length) throw new FsError('Remote directory marker is malformed.', 'FS_IO_ERROR')
  return { content, mode, kind, hash: normalizedHash(hash(content), mode, kind) }
}

/** Local execution paths with guarded remote saves, recovery and explicit durability checkpoints. */
export class ManagedFileSystem extends SandboxedFileSystem {
  readonly ready: Promise<void>
  readonly workspaceRoot: string
  readonly stateDirectory: string
  private readonly provider: string
  private readonly prefix: string
  private readonly options: Required<ManagedFileSystemOptions>
  private readonly stateFile: string
  private state: State
  private chain: Promise<void> = Promise.resolve()
  private watcher?: FSWatcher
  private timer?: ReturnType<typeof setInterval>
  private debounce?: ReturnType<typeof setTimeout>
  private owner?: FileHandle
  private initialized = false
  private stopping = false
  private closing?: Promise<void>
  private syncError?: FsError
  private externalExecution = false
  private pausing = false
  private pending = 0
  private readonly lockId = randomUUID()

  constructor(ctx: Context, readonly store: BinaryFileStore, options: ManagedFileSystemOptions) {
    super(ctx, SandboxedFileSystem.Config({ cwd: resolve(options.workspaceRoot) }))
    this.options = { workspaceId: 'workspace', syncIntervalMs: 2000, maxSyncFileBytes: 256*1024*1024, maxSyncEntries: 10000, ...options }
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(this.options.workspaceId)) throw new TypeError('Invalid remote workspace identifier.')
    for (const value of [this.options.syncIntervalMs,this.options.maxSyncFileBytes,this.options.maxSyncEntries]) if (!Number.isSafeInteger(value) || value <= 0) throw new TypeError('Managed storage limits must be positive safe integers.')
    this.workspaceRoot = resolve(options.workspaceRoot)
    this.stateDirectory = resolve(options.stateDirectory)
    if (beneath(this.workspaceRoot, this.stateDirectory)) throw new TypeError('Storage state must be outside the managed workspace.')
    this.provider = options.provider
    this.prefix = `.dsh/workspaces/v1/${this.options.workspaceId}/`
    this.stateFile = join(this.stateDirectory,'state.json')
    this.state = { version: 1, root: this.workspaceRoot, provider: this.provider, workspaceId: this.options.workspaceId, remoteId: '', entries: {} }
    this.ready = this.initialize()
    void this.ready.catch(() => {})
    const drainable = store as BinaryFileStore & { registerDrain?: (drain: () => Promise<void>) => () => void }
    const unregister = drainable.registerDrain?.(() => this.closeStorage())
    ctx.effect(() => async () => { try { await this.closeStorage() } finally { unregister?.() } }, 'file-storage.managed-workspace')
    ctx.on('tools/execute', async (_exec, next) => {
      await this.flushStorage()
      let result
      try { result = await next() } finally { await this.flushStorage() }
      return result
    })
    ctx.on('session/flush', () => this.flushStorage())
    ctx.on('agent/turn-stopping', () => this.flushStorage())
  }

  async [Service.init](): Promise<void> { await this.ready }

  get storageStatus(): { provider: string; root: string; ready: boolean; pending: number; lastError?: string } {
    return { provider: this.provider, root: this.workspaceRoot, ready: this.initialized && !this.stopping, pending: this.pending, ...(this.syncError ? { lastError: (this.syncError instanceof Error ? this.syncError.message : String(this.syncError)) } : {}) }
  }

  private async acquire(): Promise<void> {
    const path = join(this.stateDirectory,'owner.lock')
    try { this.owner = await open(path,'wx') }
    catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error
      let previous: { pid?: number }
      try { previous = JSON.parse(await readFile(path,'utf8')) } catch { throw new FsError('Workspace ownership file is unreadable; inspect it before restarting.', 'FS_IO_ERROR') }
      if (!Number.isSafeInteger(previous.pid) || previous.pid! <= 0) throw new FsError('Workspace ownership file is invalid.', 'FS_IO_ERROR')
      try { process.kill(previous.pid!,0); throw new FsError('Another process owns this managed workspace.', 'FS_IO_ERROR') }
      catch (check) { if (!(check instanceof Error && 'code' in check && check.code === 'ESRCH')) throw check }
      await unlink(path)
      this.owner = await open(path,'wx')
    }
    await this.owner.writeFile(JSON.stringify({ pid: process.pid, id: this.lockId }))
  }

  private async initialize(): Promise<void> {
    try {
      await this.store.ready
      await mkdir(this.stateDirectory,{recursive:true})
      await this.acquire()
      let missingDirectory = false
      try { await lstat(this.workspaceRoot) } catch(error) {if(error instanceof Error && 'code' in error && error.code==='ENOENT')missingDirectory=true;else throw error}
      await mkdir(this.workspaceRoot,{recursive:true})
      if ((await lstat(this.workspaceRoot)).isSymbolicLink()) throw new FsError('Managed workspace cannot be a symbolic link.', 'FS_SANDBOX_DENIED')
      const canonical = await realpath(this.workspaceRoot)
      if (relative(canonical,this.workspaceRoot) !== '') throw new FsError('Managed workspace must use its canonical local path.', 'FS_SANDBOX_DENIED')
      try {
        const saved: unknown = JSON.parse(await readFile(this.stateFile,'utf8'))
        this.state = this.validateState(saved)
      } catch (error) { if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error }
      await this.remoteIdentity()
      if(missingDirectory)this.state.entries={}
      await this.reconcile(true)
      this.watcher = watch(this.workspaceRoot,{ ignoreInitial: true, awaitWriteFinish: { stabilityThreshold: 200, pollInterval: 50 }, followSymlinks: false })
      this.watcher.on('all',() => this.schedule())
      this.watcher.on('error',(error:unknown) => { this.syncError = failure(error) })
      await new Promise<void>((ok,no) => { this.watcher!.once('ready',ok); this.watcher!.once('error',no) })
      this.initialized = true
      this.timer = setInterval(() => { void this.background() },this.options.syncIntervalMs)
      this.timer.unref()
    } catch (error) {
      this.syncError = failure(error)
      await this.release()
      throw this.syncError
    }
  }

  private validateState(value: unknown): State {
    if (!value || typeof value !== 'object' || !('version' in value) || value.version !== 1 || !('root' in value) || value.root !== this.workspaceRoot || !('provider' in value) || value.provider !== this.provider || !('workspaceId' in value) || value.workspaceId !== this.options.workspaceId || !('entries' in value) || !value.entries || typeof value.entries !== 'object' || Array.isArray(value.entries)) throw new FsError('Managed workspace state does not match this provider or directory.', 'FS_IO_ERROR')
    const entries: Record<string,Basis> = Object.create(null)
    for (const [key,item] of Object.entries(value.entries)) {
      validateKey(key)
      if (!item || typeof item !== 'object' || typeof item.version !== 'string' || typeof item.hash !== 'string' || !Number.isSafeInteger(item.mode) || item.mode < 0 || item.mode > 0o777 || !['file','directory'].includes(item.kind)) throw new FsError('Managed workspace state is malformed.', 'FS_IO_ERROR')
      entries[key] = { version:item.version, hash:item.hash, mode:item.mode, kind:item.kind }
    }
    const remoteId = 'remoteId' in value && typeof value.remoteId === 'string' ? value.remoteId : ''
    return { version:1,root:this.workspaceRoot,provider:this.provider,workspaceId:this.options.workspaceId,remoteId,entries }
  }

  private async remoteIdentity():Promise<void>{
    const key=`.dsh/workspace-owners/v1/${this.options.workspaceId}`
    let value=await this.store.get(key,4096)
    if(!value){
      if(this.state.remoteId || Object.keys(this.state.entries).length)throw new FsError('Remote workspace identity is missing. Check the selected server before recovering local files.','FS_IO_ERROR')
      try{await this.store.put(key,Buffer.from(JSON.stringify({application:'dsh-managed-workspace',version:1,id:randomUUID()})),{absent:true})}
      catch(error){if(!(error instanceof StoreError && error.code==='CONFLICT'))throw error}
      value=await this.store.get(key,4096)
    }
    if(!value)throw new FsError('Remote workspace identity could not be established.','FS_IO_ERROR')
    const identity:unknown=JSON.parse(Buffer.from(value.bytes).toString('utf8'))
    if(!identity || typeof identity!=='object' || !('application'in identity) || identity.application!=='dsh-managed-workspace' || !('version'in identity) || identity.version!==1 || !('id'in identity) || typeof identity.id!=='string')throw new FsError('Remote workspace identity is malformed.','FS_IO_ERROR')
    if(this.state.remoteId && identity.id!==this.state.remoteId)throw new FsError('The selected server contains a different workspace. Local files were retained.','FS_STALE_VERSION')
    this.state.remoteId=identity.id
  }

  private schedule(): void {
    if (this.stopping) return
    if (this.debounce) clearTimeout(this.debounce)
    this.debounce = setTimeout(() => { void this.background() },200)
    this.debounce.unref()
  }
  private async background(): Promise<void> {
    if (this.stopping || this.externalExecution) return
    try { await this.synchronize(false) } catch (error) { this.syncError = failure(error) }
  }
  async flushStorage(): Promise<void> { await this.ready; await this.synchronize(true) }
  private synchronize(strict: boolean): Promise<void> {
    const job = this.chain.catch(() => {}).then(async () => {
      if (this.externalExecution) return
      try { await this.reconcile(strict); this.syncError = undefined }
      catch (error) { this.syncError = failure(error); throw this.syncError }
    })
    this.chain = job
    return job
  }
  /** Flush this mirror, then fence its watcher while a remote execution mirror publishes through the server. */
  async pauseMaterialization(): Promise<() => Promise<void>> {
    await this.ready
    if (this.externalExecution || this.pausing || this.stopping) throw new FsError('Workspace materialization is already suspended.', 'FS_IO_ERROR')
    this.pausing = true
    const paused = this.chain.catch(() => {}).then(async () => {
      await this.reconcile(true)
      this.externalExecution = true
    })
    this.chain = paused
    try { await paused } finally { this.pausing = false }
    let released = false
    return async () => {
      if (released) return
      if (this.stopping) throw new FsError('Workspace materialization is closing.', 'FS_IO_ERROR')
      this.externalExecution = false
      await this.synchronize(true)
      released = true
    }
  }
  private async saveState(): Promise<void> {
    const temporary = this.stateFile+'.'+randomUUID()+'.tmp'
    await writeFile(temporary,JSON.stringify(this.state),{mode:0o600})
    await rename(temporary,this.stateFile)
  }
  private nativePath(key: string): string {
    validateKey(key)
    const path = resolve(this.workspaceRoot,...key.split('/'))
    if (!beneath(this.workspaceRoot,path)) throw new FsError('Stored path escapes the managed workspace.', 'FS_SANDBOX_DENIED')
    return path
  }
  private async scan(): Promise<Map<string,LocalEntry>> {
    const entries = new Map<string,LocalEntry>()
    const visit = async (directory:string):Promise<void> => {
      for (const entry of await readdir(directory,{withFileTypes:true})) {
        const path = join(directory,entry.name), key = relative(this.workspaceRoot,path).split(sep).join('/')
        validateKey(key)
        const info = await lstat(path,{bigint:true})
        if (info.isSymbolicLink()) throw new FsError(`Symbolic links cannot be saved to remote storage: ${key}`, 'FS_SANDBOX_DENIED')
        if (!info.isDirectory() && !info.isFile()) throw new FsError(`Unsupported workspace entry: ${key}`, 'FS_NOT_REGULAR_FILE')
        const mode = Number(info.mode & 0o777n), kind = info.isDirectory() ? 'directory' : 'file'
        if (Number(info.size) > this.options.maxSyncFileBytes && kind === 'file') throw new FsError(`File exceeds the managed storage limit: ${key}`, 'FS_TOO_LARGE')
        const digest = createHash('sha256')
        if (kind === 'file') for await (const chunk of createReadStream(path)) digest.update(chunk)
        const after = await lstat(path,{bigint:true})
        const stable = info.mtimeNs === after.mtimeNs && info.size === after.size && info.ino === after.ino && !after.isSymbolicLink()
        entries.set(key,{path,mode,kind,stable,size:kind==='file'?Number(info.size):0,hash:normalizedHash(digest.digest('hex'),mode,kind)})
        if (entries.size > this.options.maxSyncEntries) throw new FsError('Workspace exceeds the configured number of stored entries.', 'FS_TOO_LARGE')
        if (kind === 'directory') await visit(path)
      }
    }
    await visit(this.workspaceRoot)
    return entries
  }
  private async remote(entry: FileMetadata): Promise<ReturnType<typeof decode>> {
    const value = await this.store.get(entry.key,this.options.maxSyncFileBytes+11)
    if (!value || value.version !== entry.version) throw new FsError('Remote workspace changed during recovery; retry synchronization.', 'FS_STALE_VERSION')
    return decode(value.bytes)
  }
  private async localPayload(entry: LocalEntry): Promise<Buffer> {
    const bytes = entry.kind === 'file' ? await readFile(entry.path) : Buffer.alloc(0)
    const info = await lstat(entry.path)
    if (info.isSymbolicLink() || (entry.kind === 'file' && (bytes.length > this.options.maxSyncFileBytes || bytes.length !== entry.size)) || normalizedHash(hash(bytes),entry.mode,entry.kind) !== entry.hash) throw new FsError('File changed while preparing a save; retry when the writer is idle.', 'FS_IO_ERROR')
    return frame(bytes,entry.mode,entry.kind)
  }
  private async restore(key: string, value: Awaited<ReturnType<ManagedFileSystem['remote']>>): Promise<void> {
    const path = this.nativePath(key)
    await mkdir(dirname(path),{recursive:true})
    if (value.kind === 'directory') await mkdir(path,{recursive:true})
    else {
      const temporary = path+'.'+randomUUID()+'.dsh-tmp'
      await writeFile(temporary,value.content,{mode:value.mode})
      await rename(temporary,path)
    }
    if (process.platform !== 'win32') await chmod(path,value.mode)
  }
  private async removeLocal(entry: LocalEntry): Promise<void> { if (entry.kind === 'directory') await rmdir(entry.path); else await unlink(entry.path) }

  private async reconcile(strict: boolean): Promise<void> {
    const local = await this.scan(), remote = new Map<string,FileMetadata>()
    const folded = new Set<string>()
    for (const item of await this.store.list(this.prefix)) {
      const key = item.key.slice(this.prefix.length)
      this.nativePath(key)
      const comparison = process.platform === 'win32' ? key.toLowerCase() : key
      if (folded.has(comparison)) throw new FsError('Remote paths collide on the local filesystem.', 'FS_IO_ERROR')
      folded.add(comparison); remote.set(key,item)
    }
    if (remote.size > this.options.maxSyncEntries) throw new FsError('Remote workspace exceeds the configured entry count.', 'FS_TOO_LARGE')
    const keys = new Set([...local.keys(),...remote.keys(),...Object.keys(this.state.entries)])
    // A listing can be stale or incomplete. Verify every known omission before
    // interpreting it as a remote deletion or attempting create-if-absent.
    for (const key of keys) if (!remote.has(key)) {
      const existing = await this.store.head(this.prefix + key)
      if (existing) remote.set(key, existing)
    }
    this.pending = 0
    try {
      // Descendants are removed before directories; restoring creates required parents.
      for (const key of [...keys].sort((a,b)=>b.split('/').length-a.split('/').length || (a<b?-1:1))) {
        const current=local.get(key), stored=remote.get(key), basis=this.state.entries[key]
        if (current && !current.stable) {this.pending++;continue}
        const localSame = current?.hash === basis?.hash, remoteSame = stored?.version === basis?.version
        if (basis && localSame && remoteSame) continue
        if (!current && !stored) {delete this.state.entries[key];continue}
        this.pending++
        if (stored && current && (!basis || (!localSame && !remoteSame))) {
          const value = await this.remote(stored)
          if (current.hash !== value.hash) throw new FsError(`Concurrent remote and local changes conflict: ${key}. Both versions are retained.`, 'FS_STALE_VERSION')
          this.state.entries[key]={version:stored.version,hash:value.hash,mode:value.mode,kind:value.kind};this.pending--;continue
        }
        if (stored && (!current && !basis || localSame)) {
          const value = await this.remote(stored)
          await this.restore(key,value)
          this.state.entries[key]={version:stored.version,hash:value.hash,mode:value.mode,kind:value.kind}
        } else if (!stored && basis && localSame && current) {
          await this.removeLocal(current);delete this.state.entries[key]
        } else if (current && (!basis && !stored || remoteSame)) {
          const result = await this.store.put(this.prefix+key,await this.localPayload(current),basis?{version:basis.version}:{absent:true})
          this.state.entries[key]={version:result.version,hash:current.hash,mode:current.mode,kind:current.kind}
        } else if (!current && basis && remoteSame && stored) {
          await this.store.delete(this.prefix+key,basis.version);delete this.state.entries[key]
        } else throw new FsError(`Concurrent remote deletion or update conflicts with local changes: ${key}.`, 'FS_STALE_VERSION')
        this.pending--
      }
      if (strict && this.pending) throw new FsError('Workspace files are still changing; their final version is not yet saved.', 'FS_IO_ERROR')
    } finally { await this.saveState() }
  }

  private async release(): Promise<void> {
    if (!this.owner) return
    await this.owner.close();this.owner=undefined
    const file=join(this.stateDirectory,'owner.lock')
    const current=JSON.parse(await readFile(file,'utf8'))
    if(current.id===this.lockId)await unlink(file)
  }
  closeStorage(): Promise<void> {
    return this.closing ??= (async()=>{
      this.stopping=true
      if(this.timer)clearInterval(this.timer)
      if(this.debounce)clearTimeout(this.debounce)
      await this.watcher?.close()
      try {await this.ready;await this.synchronize(true)} finally {await this.release()}
    })()
  }

  override async resolve(path:string,opts?:{cwd?:string;signal?:AbortSignal}):Promise<FsTarget>{await this.ready;return super.resolve(path,opts)}
  override async stat(target:FsTarget,signal?:AbortSignal){await this.ready;return super.stat(target,signal)}
  override async lstat(path:string,opts?:{cwd?:string},signal?:AbortSignal){await this.ready;return super.lstat(path,opts,signal)}
  override async listDir(target:FsTarget,signal?:AbortSignal){await this.ready;return super.listDir(target,signal)}
  override async readText(target:FsTarget,signal?:AbortSignal){await this.ready;return super.readText(target,signal)}
  override async streamText(target:FsTarget,signal?:AbortSignal){await this.ready;return super.streamText(target,signal)}
  override async readBytes(target:FsTarget,signal:AbortSignal|undefined,maxBytes:number){await this.ready;return super.readBytes(target,signal,maxBytes)}
  override async readByteRange(target:FsTarget,range:{offset:number;length:number},signal?:AbortSignal){await this.ready;return super.readByteRange(target,range,signal)}
  override async watch(target:FsTarget,changed:(error?:Error)=>void,signal:AbortSignal){await this.ready;return super.watch(target,changed,signal)}
  override async writeText(target:FsTarget,content:string,expected?:FsWriteIntent,signal?:AbortSignal,policy?:SandboxExecutionPolicy):Promise<FsWriteOutcome>{await this.ready;const result=await super.writeText(target,content,expected,signal,policy);await this.flushStorage();return result}
  override async editText(target:FsTarget,edit:FsEditRequest,expected?:{version:FsVersion},signal?:AbortSignal,policy?:SandboxExecutionPolicy):Promise<FsEditOutcome>{await this.ready;const result=await super.editText(target,edit,expected,signal,policy);await this.flushStorage();return result}
  override async patchText(target:FsTarget,hunks:readonly PatchHunk[],expected?:{version:FsVersion},signal?:AbortSignal,policy?:SandboxExecutionPolicy):Promise<FsEditOutcome>{await this.ready;const result=await super.patchText(target,hunks,expected,signal,policy);await this.flushStorage();return result}
  override async deleteFile(target:FsTarget,expected?:{version:FsVersion},signal?:AbortSignal,policy?:SandboxExecutionPolicy):Promise<FsDeleteOutcome>{await this.ready;const result=await super.deleteFile(target,expected,signal,policy);await this.flushStorage();return result}
  override async moveFile(source:FsTarget,destination:FsTarget,options:Parameters<SandboxedFileSystem['moveFile']>[2],signal?:AbortSignal,policy?:SandboxExecutionPolicy):Promise<FsMoveOutcome>{await this.ready;const result=await super.moveFile(source,destination,options,signal,policy);await this.flushStorage();return result}
}
