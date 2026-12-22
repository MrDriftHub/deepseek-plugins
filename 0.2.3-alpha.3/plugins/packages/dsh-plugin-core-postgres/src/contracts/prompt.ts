// PostgreSQL owns the transaction. Prompt validates and merges changes against its current value.
export interface PromptStore {
  read(): Promise<unknown>
  update(merge: (current: unknown) => unknown, authorize: () => void): Promise<unknown>
}

export interface PromptPersistence {
  readonly ordinary: PromptStore
  readonly workspace: PromptStore
  readonly optimization: PromptStore
}
