// Opaque business records are parsed with the consumer's validators, never a driver type.
export interface RagRecord { id: string; [field: string]: unknown }
export interface RagSection { text: string; locator: string; [field: string]: unknown }
export interface RagCollection {
  get(id: string): RagRecord | undefined
  entries(): IterableIterator<[string, RagRecord]>
  put(id: string, value: RagRecord): Promise<void>
  delete(id: string): Promise<boolean>
}
export interface RagMetadata {
  readonly libraries: RagCollection
  readonly docs: RagCollection
  documentPage(library: string, user: string, storage: string, page: number, size: number, terms?: string[]):
    Promise<{page: number; total: number; owned: boolean; documents: RagRecord[]}>
  searchableLibraryIds(user: string, excluded: Set<string>): Promise<string[]>
  parsedCharacters(doc: RagRecord): Promise<number | undefined>
  readWindow(doc: RagRecord, page: number | undefined, range: {startLine: number; endLine?: number; offset: number; limit: number}):
    Promise<Record<string, unknown> | undefined>
  readParsedText(doc: RagRecord, page: number | undefined, offset: number, limit: number): Promise<string | undefined>
  saveParsedText(doc: RagRecord, text: string): Promise<void>
  pruneSuperseded(): Promise<unknown>
  purgeLibrary(id: string): Promise<unknown>
  close(): Promise<unknown>
}

type Results = Promise<{key: string; score: number}[]>
export interface RagSearchScope {
  hasChunks(): Promise<boolean>
  searchText(query: string, limit: number): Results
  vectorGenerations(key: string, published?: Set<string>): Promise<string[]>
  hitDocuments(keys: string[]): Promise<Map<string, string>>
}
export interface RagChunks {
  get(generation: string): Promise<RagSection[] | undefined>
  put(generation: string, chunks: RagSection[], doc: RagRecord): Promise<unknown>
  count(generation: string): Promise<number>
  hasAny(generations: string[]): Promise<boolean>
  delete(generation: string): Promise<unknown>
  prune(live: Set<string>, deleting?: Set<string>): Promise<unknown>
  search(generations: string[], query: string, limit: number): Results
  searchScope(user: string, libraries: string | string[] | undefined, excluded: Set<string>,
    managedOnly?: boolean, storage?: string): RagSearchScope
  hydrate(keys: string[]): Promise<Map<string, RagSection>>
  parentKeys(keys: string[]): Promise<Map<string, string>>
}

export interface RagBindings {
  namespace: string
  library: { parse(value: unknown): RagRecord }
  doc: { parse(value: unknown): RagRecord }
  writer: { run<T>(task: () => Promise<T>): Promise<T>; readonly tail: Promise<unknown> }
  terms(text: string): string[]
}
export interface RagStorageHandle {
  readonly metadata: RagMetadata
  readonly chunks: RagChunks
  readonly libraries: RagCollection
  readonly docs: RagCollection
}
export interface RagPersistenceV1 {
  /** Single, isolated catalog domain including the global RAG settings. */
  readonly domain: {
    open(spec: { name: 'ui_rag'; version: number; [field: string]: unknown }): Promise<{
      global: {get(): unknown; set(value: unknown): Promise<void>}
      table(name: string): RagCollection
      close(): Promise<void>
    }>
  }
  readonly credentials: {
    read(id: string): Promise<string | undefined>
    save(id: string, key: string, authorize: () => void): Promise<void>
    remove(id: string): Promise<void>
  }
  readonly version: 1
  readonly engine: string
  /** Undefined only when the storage domain was routed to a different backend. */
  open(options: RagBindings & { settings: {
    routeToken: string; chunkStorage?: string; catalogStorage?: string
  } }): Promise<RagStorageHandle | undefined>
}
