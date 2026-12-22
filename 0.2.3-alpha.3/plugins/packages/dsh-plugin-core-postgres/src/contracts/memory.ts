/** Immutable data on the Host's memory.storage slot. Authorization is bound on the server. */
export interface StoredDocument {
  revision: string
  value: unknown
}

export type MemoryRequest = { requestId?: string } & (
  | { op: 'readSettings' }
  | { op: 'saveSettings'; expected: string; next: StoredDocument }
  | { op: 'readSourceBatch'; owner: string; sources: [{ session: string; seqs: number[] }] }
  | { op: 'sourcePage'; owner: string; session: string; before?: number; since: number; limit: number }
)
export interface MemoryStorage {
  readonly version: 4
  request<R = unknown>(request: MemoryRequest): Promise<Readonly<{ requestId: string; result: R }>>
}
export interface MemoryStorageState {
  readonly version: 4
  readonly ready: boolean
}
