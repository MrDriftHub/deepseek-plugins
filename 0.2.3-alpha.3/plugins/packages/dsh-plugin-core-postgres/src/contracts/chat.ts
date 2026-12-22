export interface StoredDocument {
  revision: string
  value: unknown
}

/** 'default' means absent. A stale revision never overwrites a concurrent edit. */
export interface DocumentStore {
  read(): Promise<StoredDocument | undefined>
  save(expected: string, next: StoredDocument, authorize: () => void): Promise<boolean>
}

export interface ChatPersistenceV1 {
  readonly version: 1
  readonly policy: DocumentStore
}
