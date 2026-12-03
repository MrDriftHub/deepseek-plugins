/** Binary storage contract used by independently packaged file providers. */
export interface FileMetadata { key: string; version: string; size: number }
export interface FileContent extends FileMetadata { bytes: Uint8Array }
export type PutCondition = { absent: true } | { version: string }
export type StoreErrorCode = 'NOT_FOUND' | 'CONFLICT' | 'TOO_LARGE' | 'INVALID_KEY' | 'LEGACY_LAYOUT' | 'IO_ERROR'
export class StoreError extends Error {
  constructor(message: string, readonly code: StoreErrorCode, options?: ErrorOptions) {
    super(message, options)
    this.name = 'StoreError'
  }
}
/** Keys are canonical relative POSIX paths. Prefixes passed to list end in '/'. */
export interface BinaryFileStore {
  readonly ready: Promise<void>
  head(key: string, signal?: AbortSignal): Promise<FileMetadata | undefined>
  get(key: string, maxBytes: number, signal?: AbortSignal): Promise<FileContent | undefined>
  readRange(key: string, range: { offset: number; length: number }, signal?: AbortSignal): Promise<Uint8Array | undefined>
  list(prefix: string, signal?: AbortSignal): Promise<FileMetadata[]>
  /** Publication is atomic. Omitted condition means an unconditional write. */
  put(key: string, bytes: Uint8Array, condition?: PutCondition, signal?: AbortSignal): Promise<FileMetadata>
  /** Required version prevents removing a concurrent replacement. Missing counts as conflict. */
  delete(key: string, version: string, signal?: AbortSignal): Promise<void>
  close(): Promise<void>
}
export function validateKey(key: string): void {
  if (!key || key.startsWith('/') || key.endsWith('/') || key.includes('\\') || key.includes('\0') ||
      key.split('/').some(part => !part || part === '.' || part === '..') || Buffer.from(key).toString('utf8') !== key ||
      Buffer.byteLength(key) > 768) throw new StoreError('Expected a canonical relative path of at most 768 UTF-8 bytes.', 'INVALID_KEY')
}
export function validatePrefix(prefix: string): void {
  if (prefix) {
    if (!prefix.endsWith('/')) throw new StoreError('Directory prefix must end in a slash.', 'INVALID_KEY')
    validateKey(prefix.slice(0, -1))
  }
}
export function validateRange(range: { offset: number; length: number }): void {
  if (!Number.isSafeInteger(range.offset) || !Number.isSafeInteger(range.length) || range.offset < 0 || range.length < 0 ||
      !Number.isSafeInteger(range.offset + range.length)) throw new RangeError('Invalid byte range.')
}
export function validateMaxBytes(maxBytes: number): void {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw new RangeError('Invalid byte limit.')
}
