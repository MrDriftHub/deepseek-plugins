/** One earlier turn offered to the model as reference context. */
export interface HistoryEntry {
  readonly role: 'user' | 'assistant'
  readonly text: string
}

/** A resolved provider/model route, with an optional explicit effort. */
export interface ModelSelection {
  readonly provider: string
  readonly model: string
  readonly reasoningEffort?: string
}
