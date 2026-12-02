import { createHash, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { GridFSBucket, MongoClient, ObjectId, MongoServerError, ReadConcern } from 'mongodb'
import type { Collection, Db } from 'mongodb'
import {
  StoreError, validateKey, validatePrefix, validateRange, validateMaxBytes,
} from '../shared/file-storage/store.js'
import type {
  BinaryFileStore, FileContent, FileMetadata, PutCondition,
} from '../shared/file-storage/store.js'

/** One-time gate for the first physical connection, owned by the Cordis plugin. */
export interface FileSetup {
  readonly signal: AbortSignal
  authorize(): Promise<void>
}

export interface MongoFileStoreOptions {
  uri: string
  namespace: string
  database?: string
  collectionPrefix?: string
  tlsCAFile?: string
  maxPoolSize?: number
  connectTimeoutMs?: number
  operationTimeoutMs?: number
  maxFileBytes?: number
  chunkSizeBytes?: number
  maxPublicationAttempts?: number
}

export const DEFAULT_MONGO_OPTIONS = {
  database: 'dsh', collectionPrefix: 'dsh_file_storage', maxPoolSize: 10,
  connectTimeoutMs: 10000, operationTimeoutMs: 60000, maxFileBytes: 1073741824,
  chunkSizeBytes: 261120, maxPublicationAttempts: 16,
} as const

interface Entry {
  _id: string
  namespace: string
  key: string
  version: string
  size: number
  fileId: ObjectId
}
interface Upload {
  _id: ObjectId
  namespace: string
  key: string
  version: string
  startedAt: Date
}
interface Marker { _id: string; application: string; version: number }

const APPLICATION = '@dsh-workspace/fs-mongodb'
const identifier = /^[a-z][a-z0-9_]{0,47}$/
const duplicate = (error: unknown): boolean => error instanceof MongoServerError && error.code === 11000
const metadata = (entry: Entry): FileMetadata => ({ key: entry.key, version: entry.version, size: entry.size })
const escapeRegex = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** GridFS objects are immutable; a single metadata document publishes each current file atomically. */
export class MongoFileStore implements BinaryFileStore {
  readonly namespace: string
  readonly databaseName: string
  readonly collectionPrefix: string
  readonly ready: Promise<void>
  private readonly options: Required<Omit<MongoFileStoreOptions, 'tlsCAFile'>> & { tlsCAFile?: string }
  private readonly client: MongoClient
  private readonly database: Db
  private readonly entries: Collection<Entry>
  private readonly uploads: Collection<Upload>
  private readonly bucket: GridFSBucket
  private readonly pending = new Set<Promise<unknown>>()
  private closing: Promise<void> | undefined

  constructor(options: MongoFileStoreOptions, setup?: FileSetup) {
    const resolved = { ...DEFAULT_MONGO_OPTIONS, ...options }
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(resolved.namespace)) throw new TypeError('Invalid MongoDB file namespace.')
    if (!/^[A-Za-z0-9_-]{1,63}$/.test(resolved.database)) throw new TypeError('Invalid MongoDB database name.')
    if (!identifier.test(resolved.collectionPrefix)) throw new TypeError('Invalid MongoDB file collection prefix.')
    if (!/^mongodb(?:\+srv)?:\/\//.test(resolved.uri)) throw new TypeError('A MongoDB connection URI is required.')
    for (const [key, value] of new URLSearchParams(resolved.uri.split('?')[1] ?? '')) {
      if (['tlsallowinvalidcertificates', 'tlsallowinvalidhostnames', 'tlsinsecure'].includes(key.toLowerCase()) && value.toLowerCase() !== 'false') {
        throw new TypeError('MongoDB TLS certificate and hostname verification cannot be disabled.')
      }
    }
    for (const [name, value] of Object.entries({ maxPoolSize: resolved.maxPoolSize, connectTimeoutMs: resolved.connectTimeoutMs,
      operationTimeoutMs: resolved.operationTimeoutMs, maxFileBytes: resolved.maxFileBytes,
      chunkSizeBytes: resolved.chunkSizeBytes, maxPublicationAttempts: resolved.maxPublicationAttempts })) {
      if (!Number.isSafeInteger(value) || value <= 0) throw new TypeError(`Invalid MongoDB file option ${name}.`)
    }
    if (resolved.chunkSizeBytes > 4194304) throw new TypeError('MongoDB GridFS chunks must not exceed 4 MiB.')
    this.options = resolved
    this.namespace = resolved.namespace
    this.databaseName = resolved.database
    this.collectionPrefix = resolved.collectionPrefix
    this.client = new MongoClient(resolved.uri, {
      maxPoolSize: resolved.maxPoolSize,
      connectTimeoutMS: resolved.connectTimeoutMs,
      serverSelectionTimeoutMS: resolved.connectTimeoutMs,
      socketTimeoutMS: resolved.operationTimeoutMs,
      waitQueueTimeoutMS: resolved.operationTimeoutMs,
      tlsAllowInvalidCertificates: false, tlsAllowInvalidHostnames: false,
      ...(resolved.tlsCAFile ? { tlsCAFile: resolved.tlsCAFile } : {}),
    })
    this.database = this.client.db(resolved.database, {
      readPreference: 'primary', readConcern: new ReadConcern('majority'), writeConcern: { w: 'majority', j: true },
    })
    this.entries = this.database.collection<Entry>(`${resolved.collectionPrefix}_entries`)
    this.uploads = this.database.collection<Upload>(`${resolved.collectionPrefix}_uploads`)
    this.bucket = new GridFSBucket(this.database, {
      bucketName: `${resolved.collectionPrefix}_blobs`, chunkSizeBytes: resolved.chunkSizeBytes,
      writeConcern: { w: 'majority', j: true },
    })
    this.ready = this.initialize(setup).catch(async error => {
      await this.client.close().catch(() => {})
      throw this.failure(error)
    })
    void this.ready.catch(() => {})
  }

  async head(key: string, signal?: AbortSignal): Promise<FileMetadata | undefined> {
    validateKey(key)
    return this.run(async () => {
      const entry = await this.findEntry(key, signal)
      return entry ? metadata(entry) : undefined
    }, signal)
  }

  async get(key: string, maxBytes: number, signal?: AbortSignal): Promise<FileContent | undefined> {
    validateKey(key)
    validateMaxBytes(maxBytes)
    return this.run(async () => {
      const entry = await this.findEntry(key, signal)
      if (!entry) return undefined
      if (entry.size > maxBytes) throw new StoreError('File exceeds the requested byte limit.', 'TOO_LARGE')
      const bytes = await this.download(entry, 0, entry.size, maxBytes, signal)
      return { ...metadata(entry), bytes }
    }, signal)
  }

  async readRange(key: string, range: { offset: number; length: number }, signal?: AbortSignal): Promise<Uint8Array | undefined> {
    validateKey(key)
    validateRange(range)
    return this.run(async () => {
      const entry = await this.findEntry(key, signal)
      if (!entry) return undefined
      const offset = Math.min(range.offset, entry.size)
      const length = Math.min(range.length, entry.size - offset)
      return this.download(entry, offset, length, length, signal)
    }, signal)
  }

  async list(prefix: string, signal?: AbortSignal): Promise<FileMetadata[]> {
    validatePrefix(prefix)
    return this.run(async () => {
      const rows = await this.entries.find({ namespace: this.namespace, key: { $regex: '^' + escapeRegex(prefix) } }, { signal }).sort({ key: 1 }).toArray()
      return rows.map(row => metadata(this.validateEntry(row)))
    }, signal)
  }

  async put(key: string, bytes: Uint8Array, condition?: PutCondition, signal?: AbortSignal): Promise<FileMetadata> {
    validateKey(key)
    if (bytes.byteLength > this.options.maxFileBytes) return Promise.reject(new StoreError('File exceeds the configured upload limit.', 'TOO_LARGE'))
    const snapshot = Buffer.from(bytes)
    return this.run(async () => {
      const entry: Entry = { _id: this.keyId(key), namespace: this.namespace, key, version: randomUUID(), size: snapshot.length, fileId: new ObjectId() }
      let publicationStarted = false
      let knownUnpublished = true
      try {
        await this.uploads.insertOne({ _id: entry.fileId, namespace: this.namespace, key, version: entry.version, startedAt: new Date() })
        const stream = this.bucket.openUploadStreamWithId(entry.fileId, key, {
          metadata: { application: APPLICATION, namespace: this.namespace, key, version: entry.version },
        })
        const uploadDeadline = AbortSignal.timeout(this.options.operationTimeoutMs)
        const uploadSignal = signal ? AbortSignal.any([signal, uploadDeadline]) : uploadDeadline
        try { await pipeline(Readable.from([snapshot]), stream, { signal: uploadSignal }) } catch (error) {
          await stream.abort().catch(() => {})
          throw error
        }
        signal?.throwIfAborted()
        publicationStarted = true
        knownUnpublished = false
        if (condition && 'absent' in condition) {
          try { await this.entries.insertOne(entry) } catch (error) {
            if (duplicate(error)) { knownUnpublished = true; throw new StoreError('File already exists.', 'CONFLICT') }
            throw error
          }
        } else if (condition && 'version' in condition) {
          const result = await this.entries.replaceOne({ _id: entry._id, namespace: this.namespace, key, version: condition.version }, entry)
          if (result.matchedCount !== 1) { knownUnpublished = true; throw new StoreError('File version changed or the file no longer exists.', 'CONFLICT') }
        } else {
          let published = false
          for (let attempt = 0; attempt < this.options.maxPublicationAttempts; attempt++) {
            signal?.throwIfAborted()
            try {
              await this.entries.replaceOne({ _id: entry._id, namespace: this.namespace, key }, entry, { upsert: true })
              published = true
              break
            } catch (error) {
              if (!duplicate(error)) throw error
              const prior = await this.entries.findOne({ _id: entry._id }, { signal })
              if (prior) this.validateEntry(prior, key)
            }
          }
          if (!published) { knownUnpublished = true; throw new StoreError('File publication remained contended; retry the write.', 'IO_ERROR') }
        }
        // A failed housekeeping acknowledgement must never delete an already published object.
        await this.uploads.deleteOne({ _id: entry.fileId, namespace: this.namespace }).catch(() => {})
        return metadata(entry)
      } catch (error) {
        if (!publicationStarted || knownUnpublished) await this.discardUnpublished(entry.fileId)
        throw error
      }
    }, signal)
  }

  async delete(key: string, version: string, signal?: AbortSignal): Promise<void> {
    validateKey(key)
    return this.run(async () => {
      signal?.throwIfAborted()
      const result = await this.entries.deleteOne({ _id: this.keyId(key), namespace: this.namespace, key, version })
      if (result.deletedCount !== 1) throw new StoreError('File version changed or the file no longer exists.', 'CONFLICT')
      // Retain published GridFS objects: a reader may already hold this version's pointer.
    }, signal)
  }

  close(): Promise<void> {
    return this.closing ??= (async () => {
      await this.ready.catch(() => {})
      await Promise.allSettled([...this.pending])
      await this.client.close()
    })()
  }

  private async initialize(setup?: FileSetup): Promise<void> {
    await this.client.connect()
    const markers = this.database.collection<Marker>(`${this.collectionPrefix}_meta`)
    let marker = await markers.findOne({ _id: 'provider' })
    if (!marker) {
      const names = [`${this.collectionPrefix}_entries`, `${this.collectionPrefix}_uploads`, `${this.collectionPrefix}_blobs.files`, `${this.collectionPrefix}_blobs.chunks`]
      const prior = await this.database.listCollections({ name: { $in: names } }, { nameOnly: true }).toArray()
      if (prior.length && !await markers.findOne({ _id: 'provider' })) throw new StoreError('MongoDB collection prefix is already used by unrecognized data.', 'IO_ERROR')
      await setup?.authorize()
      try { await markers.insertOne({ _id: 'provider', application: APPLICATION, version: 1 }) } catch (error) { if (!duplicate(error)) throw error }
      marker = await markers.findOne({ _id: 'provider' })
    }
    if (marker?.application !== APPLICATION || marker.version !== 1) throw new StoreError('Unsupported MongoDB file storage format.', 'IO_ERROR')
    await setup?.authorize()
    await this.entries.createIndex({ namespace: 1, key: 1 }, { unique: true, name: 'namespace_key' })
    await setup?.authorize()
    await this.uploads.createIndex({ namespace: 1 }, { name: 'upload_namespace' })
  }

  private keyId(key: string): string {
    return createHash('sha256').update(JSON.stringify([this.namespace, key])).digest('hex')
  }

  private validateEntry(entry: Entry, expectedKey?: string): Entry {
    try { validateKey(entry.key) } catch (error) { throw new StoreError('Stored MongoDB path is invalid.', 'IO_ERROR', { cause: error }) }
    if (entry.namespace !== this.namespace || (expectedKey !== undefined && entry.key !== expectedKey)
      || entry._id !== this.keyId(entry.key) || !(entry.fileId instanceof ObjectId)
      || typeof entry.version !== 'string' || !entry.version
      || !Number.isSafeInteger(entry.size) || entry.size < 0) {
      throw new StoreError('Stored MongoDB file metadata is invalid.', 'IO_ERROR')
    }
    return entry
  }

  private async findEntry(key: string, signal?: AbortSignal): Promise<Entry | undefined> {
    const entry = await this.entries.findOne({ _id: this.keyId(key) }, { signal })
    return entry ? this.validateEntry(entry, key) : undefined
  }

  private async download(entry: Entry, offset: number, length: number, maxBytes: number, signal?: AbortSignal): Promise<Uint8Array> {
    if (!length) return new Uint8Array()
    signal?.throwIfAborted()
    const deadline = AbortSignal.timeout(this.options.operationTimeoutMs)
    const readSignal = signal ? AbortSignal.any([signal, deadline]) : deadline
    const stream = this.bucket.openDownloadStream(entry.fileId, { start: offset, end: offset + length })
    const abort = () => stream.destroy(readSignal.reason instanceof Error ? readSignal.reason : new Error('File read was aborted.'))
    readSignal.addEventListener('abort', abort, { once: true })
    if (readSignal.aborted) abort()
    try {
      const chunks: Buffer[] = []
      let total = 0
      for await (const chunk of stream) {
        readSignal.throwIfAborted()
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        total += bytes.length
        if (total > maxBytes) throw new StoreError('File exceeds the requested byte limit.', 'TOO_LARGE')
        chunks.push(bytes)
      }
      if (total !== length) throw new StoreError('MongoDB file length does not match its metadata.', 'IO_ERROR')
      return Buffer.concat(chunks, total)
    } finally {
      readSignal.removeEventListener('abort', abort)
      if (!stream.destroyed) stream.destroy()
    }
  }

  private async discardUnpublished(id: ObjectId): Promise<void> {
    // Only this operation can have written this unique id, and publication was definitively refused.
    try {
      await this.database.collection(`${this.collectionPrefix}_blobs.files`).deleteOne({ _id: id })
      await this.database.collection(`${this.collectionPrefix}_blobs.chunks`).deleteMany({ files_id: id })
      await this.uploads.deleteOne({ _id: id, namespace: this.namespace })
    } catch { /* Retain reservation on failure so offline maintenance can identify the orphan safely. */ }
  }

  private run<T>(operation: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (this.closing) return Promise.reject(new StoreError('MongoDB file storage is closed.', 'IO_ERROR'))
    const task = (async () => {
      try { signal?.throwIfAborted(); await this.ready; signal?.throwIfAborted(); return await operation() }
      catch (error) { if (signal?.aborted) throw signal.reason; throw this.failure(error) }
    })()
    this.pending.add(task)
    void task.finally(() => { this.pending.delete(task) }).catch(() => {})
    return task
  }

  private failure(error: unknown): StoreError {
    return error instanceof StoreError ? error : new StoreError('MongoDB file storage operation failed.', 'IO_ERROR', { cause: error })
  }
}
