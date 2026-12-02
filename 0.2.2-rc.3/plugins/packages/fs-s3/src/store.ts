import { randomUUID } from 'node:crypto'
import {
  S3Client, HeadBucketCommand, HeadObjectCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand,
  type S3ClientConfig, type GetObjectCommandOutput,
} from '@aws-sdk/client-s3'
import {
  StoreError, validateKey, validatePrefix, validateRange, validateMaxBytes,
  type BinaryFileStore, type FileMetadata, type FileContent, type PutCondition,
} from '../shared/file-storage/store.js'

/** One-time gate for the first physical connection, owned by the Cordis plugin. */
export interface FileSetup {
  readonly signal: AbortSignal
  authorize(): Promise<void>
}

/** Fixed physical framing; payload offsets never depend on JSON or metadata lengths. */
const MAGIC = Buffer.from('DSH-S3-FILES-V1', 'ascii')
const HEADER_SIZE = 52
const FORMAT = '1'
const ENTRY_LEAF = '@entry'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const ETAG = /^"[A-Za-z0-9._:-]{1,128}"$/
type Kind = 'file' | 'deleted'
interface ObjectState extends FileMetadata { kind: Kind; writeId: string }
type ObjectHeaders = { ETag?: string; ContentLength?: number; Metadata?: Record<string, string> }

export interface S3FileStoreOptions {
  endpoint?: string
  region: string
  credentials: S3ClientConfig['credentials']
  bucket: string
  /** Dedicated canonical prefix, optionally ending in '/'; never an empty bucket-wide prefix. */
  prefix: string
  namespace: string
  forcePathStyle?: boolean
}

function status(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('$metadata' in error)) return undefined
  return (error.$metadata as { httpStatusCode?: number } | undefined)?.httpStatusCode
}
function conditionalFailure(error: unknown): boolean { return [409, 412].includes(status(error) ?? 0) }
function missing(error: unknown): boolean {
  return status(error) === 404 && !(error instanceof Error && error.name === 'NoSuchBucket')
}
function failed(error: unknown, message: string, signal?: AbortSignal): never {
  signal?.throwIfAborted()
  if (error instanceof StoreError) throw error
  throw new StoreError(message, 'IO_ERROR', { cause: error })
}
function checkVersion(version: string): void {
  if (!ETAG.test(version)) throw new StoreError('The observed object version is invalid.', 'CONFLICT')
}
function destroyBody(body: GetObjectCommandOutput['Body']): void {
  if (body && 'destroy' in body && typeof body.destroy === 'function') body.destroy()
}
async function collect(body: GetObjectCommandOutput['Body'], maximum: number, signal?: AbortSignal): Promise<Buffer> {
  if (!body || !(Symbol.asyncIterator in body)) throw new StoreError('S3 returned an unsupported response stream.', 'IO_ERROR')
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for await (const chunk of body as AsyncIterable<Uint8Array>) {
      signal?.throwIfAborted()
      size += chunk.byteLength
      if (size > maximum) throw new StoreError('The file exceeds the requested byte limit.', 'TOO_LARGE')
      chunks.push(chunk)
    }
    return Buffer.concat(chunks, size)
  } catch (error) {
    destroyBody(body)
    throw error
  }
}
function frame(bytes: Uint8Array, kind: Kind): { body: Buffer; metadata: Record<string, string> } {
  const writeId = randomUUID()
  return {
    body: Buffer.concat([MAGIC, Buffer.from((kind === 'file' ? 'F' : 'D') + writeId, 'ascii'), bytes]),
    metadata: { 'dsh-file-format': FORMAT, 'dsh-file-kind': kind, 'dsh-file-write': writeId },
  }
}
function describe(headers: ObjectHeaders, key: string): ObjectState {
  const kind = headers.Metadata?.['dsh-file-kind']
  const writeId = headers.Metadata?.['dsh-file-write']
  const length = headers.ContentLength
  if (headers.Metadata?.['dsh-file-format'] !== FORMAT || (kind !== 'file' && kind !== 'deleted') ||
      !writeId || !UUID.test(writeId) || !headers.ETag || !ETAG.test(headers.ETag) ||
      length === undefined || !Number.isSafeInteger(length) || length < HEADER_SIZE ||
      (kind === 'deleted' && length !== HEADER_SIZE)) {
    throw new StoreError('The S3 namespace contains an unsupported file object.', 'IO_ERROR')
  }
  return { key, version: headers.ETag, size: length - HEADER_SIZE, kind, writeId }
}
function publicMetadata(state: FileMetadata): FileMetadata {
  return { key: state.key, version: state.version, size: state.size }
}

/** Encoded directory segments can never collide with the reserved object leaf. */
function encodedPath(key: string): string {
  return key.split('/').map(segment => `s${Buffer.from(segment, 'utf8').toString('base64url')}`).join('/')
}

/** Reject aliases, invalid UTF-8 and foreign objects rather than silently omitting data. */
function decodedPath(path: string): string {
  const segments = path.split('/')
  if (segments.pop() !== ENTRY_LEAF || segments.length === 0 || segments.some(segment => !/^s[A-Za-z0-9_-]+$/.test(segment))) {
    throw new StoreError('The S3 namespace contains an unsupported encoded file path.', 'IO_ERROR')
  }
  const key = segments.map(segment => Buffer.from(segment.slice(1), 'base64url').toString('utf8')).join('/')
  try { validateKey(key) }
  catch (error) { throw new StoreError('The S3 namespace contains an invalid encoded file path.', 'IO_ERROR', { cause: error }) }
  if (`${encodedPath(key)}/${ENTRY_LEAF}` !== path) {
    throw new StoreError('The S3 namespace contains a noncanonical encoded file path.', 'IO_ERROR')
  }
  return key
}

/**
 * Dedicated-prefix S3 storage. Logical deletion is a conditional tombstone PUT:
 * compatibility never depends on an S3 service honoring conditional DELETE.
 */
export class S3FileStore implements BinaryFileStore {
  readonly ready: Promise<void>
  readonly namespace: string
  private readonly client: S3Client
  private readonly prefix: string
  private readonly objectPrefix: string
  private readonly pending = new Set<Promise<unknown>>()
  private closing?: Promise<void>

  constructor(private readonly options: S3FileStoreOptions, setup?: FileSetup, setupPrepared = false) {
    const prefix = options.prefix.endsWith('/') ? options.prefix : `${options.prefix}/`
    validatePrefix(prefix)
    if (!options.prefix || !/^[A-Za-z0-9_-]{1,128}$/.test(options.namespace)) {
      throw new StoreError('Configure a dedicated S3 prefix and an alphanumeric namespace.', 'INVALID_KEY')
    }
    this.prefix = `${prefix}${options.namespace}/`
    if (Buffer.byteLength(this.prefix) > 200) {
      throw new StoreError('Configure a dedicated S3 prefix of at most 200 UTF-8 bytes.', 'INVALID_KEY')
    }
    this.objectPrefix = `${this.prefix}objects/v2/`
    this.namespace = options.namespace
    this.client = new S3Client({
      endpoint: options.endpoint, region: options.region, credentials: options.credentials,
      forcePathStyle: options.forcePathStyle ?? true,
      requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED',
    })
    this.ready = this.initialize(setup, setupPrepared)
    void this.ready.catch(() => {})
  }

  private async initialize(setup: FileSetup | undefined, setupPrepared: boolean): Promise<void> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.options.bucket }), { abortSignal: setup?.signal })
      const legacy = await this.client.send(new ListObjectsV2Command({
        Bucket: this.options.bucket, Prefix: `${this.prefix}objects/v1/`, MaxKeys: 1,
      }), { abortSignal: setup?.signal })
      if (legacy.Contents?.length || legacy.CommonPrefixes?.length || legacy.IsTruncated) {
        throw new StoreError('This S3 namespace contains legacy objects/v1 data. Choose a fresh namespace for the current version.', 'LEGACY_LAYOUT')
      }
      if (setupPrepared) return
      // A server silently ignoring CAS headers must never receive user data.
      const key = `${this.prefix}checks/v1/${randomUUID()}`
      let current: string | undefined
      try {
        await setup?.authorize()
        current = await this.write(key, new Uint8Array(), 'file', { absent: true }, setup?.signal)
        const expectRejected = async (condition: PutCondition): Promise<void> => {
          await setup?.authorize()
          try { current = await this.write(key, new Uint8Array(), 'file', condition, setup?.signal) }
          catch (error) { if (conditionalFailure(error)) return; throw error }
          throw new StoreError('The S3 service ignores conditional PUT requests; choose a compatible service.', 'IO_ERROR')
        }
        await expectRejected({ absent: true })
        const wrongVersion = `"${current[1] === '0' ? '1' : '0'}${current.slice(2)}`
        await expectRejected({ version: wrongVersion })
      } finally {
        if (current !== undefined) await this.write(key, new Uint8Array(), 'deleted', { version: current })
      }
    } catch (error) { failed(error, 'S3 file storage could not initialize. Check the bucket, permissions and conditional PUT support.') }
  }

  private objectKey(key: string): string {
    const physical = `${this.objectPrefix}${encodedPath(key)}/${ENTRY_LEAF}`
    if (Buffer.byteLength(physical) > 1024) {
      throw new StoreError('The encoded file path exceeds the S3 key limit; shorten the path or configured prefix.', 'INVALID_KEY')
    }
    return physical
  }

  private run<T>(operation: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const task = (async () => {
      if (this.closing) throw new StoreError('S3 file storage is closed.', 'IO_ERROR')
      signal?.throwIfAborted()
      if (signal) {
        let onAbort: (() => void) | undefined
        try {
          await Promise.race([
            this.ready,
            new Promise<never>((_resolve, reject) => {
              onAbort = () => reject(signal.reason)
              signal.addEventListener('abort', onAbort, { once: true })
              if (signal.aborted) onAbort()
            }),
          ])
        } finally { if (onAbort) signal.removeEventListener('abort', onAbort) }
      } else await this.ready
      if (this.closing) throw new StoreError('S3 file storage is closed.', 'IO_ERROR')
      signal?.throwIfAborted()
      return operation()
    })()
    this.pending.add(task)
    void task.then(() => this.pending.delete(task), () => this.pending.delete(task))
    return task
  }

  private async rawHead(key: string, signal?: AbortSignal): Promise<ObjectState | undefined> {
    try {
      const output = await this.client.send(new HeadObjectCommand({ Bucket: this.options.bucket, Key: this.objectKey(key) }), { abortSignal: signal })
      return describe(output, key)
    } catch (error) {
      if (missing(error)) return undefined
      failed(error, 'S3 file metadata could not be read.', signal)
    }
  }

  private async write(key: string, bytes: Uint8Array, kind: Kind, condition?: PutCondition, signal?: AbortSignal): Promise<string> {
    const data = frame(bytes, kind)
    const response = await this.client.send(new PutObjectCommand({
      Bucket: this.options.bucket, Key: key, Body: data.body, ContentLength: data.body.byteLength,
      ContentType: 'application/octet-stream', Metadata: data.metadata,
      ...condition && ('absent' in condition ? { IfNoneMatch: '*' } : { IfMatch: condition.version }),
    }), { abortSignal: signal })
    if (!response.ETag || !ETAG.test(response.ETag)) throw new StoreError('S3 did not return a usable object version.', 'IO_ERROR')
    return response.ETag
  }

  head(key: string, signal?: AbortSignal): Promise<FileMetadata | undefined> {
    validateKey(key)
    return this.run(async () => {
      const state = await this.rawHead(key, signal)
      return state?.kind === 'file' ? publicMetadata(state) : undefined
    }, signal)
  }

  get(key: string, maxBytes: number, signal?: AbortSignal): Promise<FileContent | undefined> {
    validateKey(key)
    validateMaxBytes(maxBytes)
    return this.run(async () => {
      let output: GetObjectCommandOutput | undefined
      try {
        output = await this.client.send(new GetObjectCommand({ Bucket: this.options.bucket, Key: this.objectKey(key) }), { abortSignal: signal })
        const state = describe(output, key)
        if (state.kind === 'deleted') { destroyBody(output.Body); return undefined }
        if (state.size > maxBytes) throw new StoreError('The file exceeds the requested byte limit.', 'TOO_LARGE')
        const body = await collect(output.Body, Math.min(Number.MAX_SAFE_INTEGER, maxBytes + HEADER_SIZE), signal)
        const expected = Buffer.concat([MAGIC, Buffer.from('F' + state.writeId, 'ascii')])
        if (body.byteLength !== state.size + HEADER_SIZE || !body.subarray(0, HEADER_SIZE).equals(expected)) {
          throw new StoreError('The S3 file envelope is invalid or truncated.', 'IO_ERROR')
        }
        return { ...publicMetadata(state), bytes: body.subarray(HEADER_SIZE) }
      } catch (error) {
        destroyBody(output?.Body)
        if (missing(error)) return undefined
        failed(error, 'The S3 file could not be read.', signal)
      }
    }, signal)
  }

  readRange(key: string, range: { offset: number; length: number }, signal?: AbortSignal): Promise<Uint8Array | undefined> {
    validateKey(key)
    validateRange(range)
    return this.run(async () => {
      const state = await this.rawHead(key, signal)
      if (state?.kind !== 'file') return undefined
      if (range.length === 0 || range.offset >= state.size) return new Uint8Array()
      const length = Math.min(range.length, state.size - range.offset)
      const start = HEADER_SIZE + range.offset
      const end = start + length - 1
      let output: GetObjectCommandOutput | undefined
      try {
        output = await this.client.send(new GetObjectCommand({
          Bucket: this.options.bucket, Key: this.objectKey(key), Range: `bytes=${start}-${end}`, IfMatch: state.version,
        }), { abortSignal: signal })
        if (output.ContentRange !== `bytes ${start}-${end}/${state.size + HEADER_SIZE}` || output.ContentLength !== length) {
          throw new StoreError('The S3 service did not honor the requested byte range.', 'IO_ERROR')
        }
        const body = await collect(output.Body, length, signal)
        if (body.byteLength !== length) throw new StoreError('S3 returned a truncated byte range.', 'IO_ERROR')
        return body
      } catch (error) {
        destroyBody(output?.Body)
        if (conditionalFailure(error) || missing(error)) throw new StoreError('The file changed during the range read.', 'CONFLICT', { cause: error })
        failed(error, 'The S3 byte range could not be read.', signal)
      }
    }, signal)
  }

  list(prefix: string, signal?: AbortSignal): Promise<FileMetadata[]> {
    validatePrefix(prefix)
    return this.run(async () => {
      const found: FileMetadata[] = []
      let token: string | undefined
      const tokens = new Set<string>()
      const physicalPrefix = prefix ? this.objectKey(prefix.slice(0, -1)).slice(0, -ENTRY_LEAF.length) : this.objectPrefix
      try {
        do {
          const page = await this.client.send(new ListObjectsV2Command({
            Bucket: this.options.bucket, Prefix: physicalPrefix, ContinuationToken: token,
          }), { abortSignal: signal })
          for (const item of page.Contents ?? []) {
            if (!item.Key?.startsWith(physicalPrefix)) throw new StoreError('S3 listed an object outside the requested prefix.', 'IO_ERROR')
            const key = decodedPath(item.Key.slice(this.objectPrefix.length))
            // The directory's own @entry can be inside its physical prefix.
            if (!key.startsWith(prefix)) continue
            const state = await this.rawHead(key, signal)
            if (state?.kind === 'file') found.push(publicMetadata(state))
          }
          token = page.IsTruncated ? page.NextContinuationToken : undefined
          if (page.IsTruncated && (!token || tokens.has(token))) throw new StoreError('S3 returned an invalid continuation token.', 'IO_ERROR')
          if (token) tokens.add(token)
        } while (token)
        return found.sort((left, right) => left.key < right.key ? -1 : left.key > right.key ? 1 : 0)
      } catch (error) { failed(error, 'S3 files could not be listed.', signal) }
    }, signal)
  }

  put(key: string, bytes: Uint8Array, condition?: PutCondition, signal?: AbortSignal): Promise<FileMetadata> {
    validateKey(key)
    if (condition && 'version' in condition) checkVersion(condition.version)
    return this.run(async () => {
      try {
        let guard = condition
        if (condition) {
          const previous = await this.rawHead(key, signal)
          if ('absent' in condition) {
            if (previous?.kind === 'file') throw new StoreError('A file already exists at this key.', 'CONFLICT')
            guard = previous ? { version: previous.version } : { absent: true }
          } else if (previous?.kind !== 'file' || previous.version !== condition.version) {
            throw new StoreError('The file no longer has the observed version.', 'CONFLICT')
          }
        }
        const version = await this.write(this.objectKey(key), bytes, 'file', guard, signal)
        return { key, version, size: bytes.byteLength }
      } catch (error) {
        if (conditionalFailure(error) || (condition && missing(error))) throw new StoreError('The file changed before the write completed.', 'CONFLICT', { cause: error })
        failed(error, 'The S3 file could not be written.', signal)
      }
    }, signal)
  }

  delete(key: string, version: string, signal?: AbortSignal): Promise<void> {
    validateKey(key)
    checkVersion(version)
    return this.run(async () => {
      try {
        const previous = await this.rawHead(key, signal)
        if (previous?.kind !== 'file' || previous.version !== version) throw new StoreError('The file is missing or changed before deletion.', 'CONFLICT')
        await this.write(this.objectKey(key), new Uint8Array(), 'deleted', { version }, signal)
      } catch (error) {
        if (conditionalFailure(error) || missing(error)) throw new StoreError('The file changed before deletion completed.', 'CONFLICT', { cause: error })
        failed(error, 'The S3 file could not be deleted.', signal)
      }
    }, signal)
  }

  close(): Promise<void> {
    this.closing ??= (async () => {
      await this.ready.catch(() => {})
      await Promise.allSettled([...this.pending])
      this.client.destroy()
    })()
    return this.closing
  }
}
