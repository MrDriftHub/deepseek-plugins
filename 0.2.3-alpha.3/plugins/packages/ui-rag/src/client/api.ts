export type Visibility = 'private' | 'public'
export interface ImportJob {
  id: string
  name: string
  kind: 'document' | 'archive'
  source: string
  status: 'queued' | 'processing' | 'failed'
  phase?: 'extracting' | 'storing' | 'indexing'
  message?: string
  attempts: number
  canRetry: boolean
  canMoveUp: boolean
  canMoveDown: boolean
}
export interface ImportSnapshot {
  count: number
  jobs: ImportJob[]
  cursor: number
  events: { id: string; status: 'finished' | 'failed' }[]
}
export interface Library {
  id: string
  name: string
  description: string
  author: string
  visibility: Visibility
  owned: boolean
  enabled: boolean
  count: number
  closing: boolean
  deleting?: boolean
  deletionError?: string
}
export interface Doc {
  url: string
  id: string
  name: string
  author: string
  visibility: Visibility
  owned: boolean
  updated: string
  status: string
  rebuilding?: boolean
  textOnly?: boolean
  message?: string
}
export interface Hit {
  id: string
  libraryId: string
  chunkId: string
  parentChunkId?: string
  generation: string
  name: string
  library: string
  author: string
  text: string
  locator: string
  score: number
  scoreKind: string
  url: string
  page?: number
}
export interface Model {
  provider: 'openai' | 'ollama'
  check_embedding_ctx_length?: false
  address: string
  model: string
  dimension: number
  hasSecret: boolean
  key?: string
}
export interface StorageEngine {
  label: string
  addressExample?: string
}
export interface StorageConnection {
  engine: string
  address: string
  schema?: string
  hasSecret: boolean
  key?: string
}
export interface Store extends StorageConnection {
  index: string
  metric: string
}
export interface Rerank {
  provider: 'bailian' | 'siliconflow' | 'ollama' | 'custom'
  model: string
  address: string
  hasSecret: boolean
  key?: string
}
export interface Retrieval {
  mode: 'hybrid' | 'vector' | 'text'
  vectorCandidates: number
  readMaxCharacters: number
  textCandidates: number
  limit: number
  fusion: 'rrf' | 'weighted-rrf'
  vectorWeight: number
}
export interface Cleaning {
  spaces: boolean
  blankLines: boolean
  invalidCharacters: boolean
  links: boolean
  paths: boolean
  rules: { pattern: string; flags: string; replacement: string }[]
}
export interface Chunking {
  strategy: 'recursive' | 'fixed' | 'separator' | 'token' | 'structure' | 'semantic' | 'parent-child'
  size: number
  childSize?: number
  childOverlap?: number
  overlap?: number
  separator?: string
  encoding?: 'cl100k_base' | 'o200k_base'
  threshold?: number
}
export interface Database extends StorageConnection {
  ssl?: boolean
}
export interface ModelSwitch {
  id: string
  status: 'building' | 'verifying' | 'failed'
  model: Model
  total: number
  completed: number
  failed: number
  message?: string
}
export interface Config {
  database: Database
  databaseEngines: Record<string, StorageEngine & { defaults: Pick<Database, 'schema' | 'ssl'> }>
  rerank: Rerank
  cleaning: Cleaning
  chunking: Chunking
  revision: string
  model: Model
  modelSwitch?: ModelSwitch
  store: Store
  engines: Record<
    string,
    StorageEngine & {
      indexHint?: string
      indexes: Record<string, string>
      metrics: Record<string, string>
    }
  >
  retrieval: Retrieval
  prompt: { text: string }
}
export type Section = 'database' | 'model' | 'rerank' | 'store' | 'cleaning' | 'chunking' | 'retrieval' | 'prompt'
export const scopeName = (v: Visibility) => (v === 'public' ? '公共' : '私有')
export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}
export class Api {
  constructor(private readonly signal: AbortSignal) {}
  async call<T>(path: string, data?: unknown, bytes?: File, signal = this.signal): Promise<T> {
    const response = await fetch('/api/ui-rag/' + path, {
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      method: data === undefined && !bytes ? 'GET' : 'POST',
      signal,
      headers: bytes
        ? { 'Content-Type': 'application/octet-stream' }
        : data === undefined
          ? {}
          : { 'Content-Type': 'application/json' },
      body: bytes || (data === undefined ? undefined : JSON.stringify(data)),
    })
    const result = await response.json().catch(() => ({ error: '服务暂不可用' }))
    if (!response.ok) throw new ApiError(response.status, result.error || '请求失败')
    return result
  }
}
