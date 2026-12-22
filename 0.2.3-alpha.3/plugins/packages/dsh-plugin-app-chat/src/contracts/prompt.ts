export interface ChatPromptSection {
  readonly name: string
  readonly order: number
  readonly text: string
}

/** Ordinary Chat asks for the latest presentation at bind and before each input. */
export interface ChatPromptSlot {
  register(resolve: () => readonly ChatPromptSection[]): () => void
}
