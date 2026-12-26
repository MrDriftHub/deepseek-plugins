/** Flush the copied official editors through their own Apply path before the outer configuration is read. */
import { createContext, useContext, useEffect, useId, useRef } from 'react'
import type { RefObject } from 'react'

export interface EditorDraft {
  dirty: boolean
  applyOnSave?: boolean
  busy: boolean
  canApply: boolean
  validationMessage?: string
  fingerprint: string
  apply(): Promise<boolean>
}
export interface RegisteredEditor extends EditorDraft { visible(): boolean }
export interface ModelSelection {
  row?: { provider: string; id: string }
  groups: readonly { provider: string; models: readonly { id: string }[] }[]
  onValidityChange(valid: boolean): void
  revealApiKey?(provider: string, signal: AbortSignal): Promise<string>
}
export interface EditorDraftRegistry {
  selection?: ModelSelection
  settings: boolean
  register(id: string, editor: () => RegisteredEditor): () => void
  changed(): void
}
export const EditorDraftContext = createContext<EditorDraftRegistry | null>(null)

export function useModelSettings(): boolean { return useContext(EditorDraftContext)?.settings === true }

/** @param draft - The editor's current state and exact Apply action. @returns The root ref used to exclude deliberately hidden add-mode drafts from an outer Save. */
export function useEditorDraft(draft: EditorDraft): RefObject<HTMLDivElement> {
  const registry = useContext(EditorDraftContext), id = useId(), element = useRef<HTMLDivElement>(null), current = useRef(draft)
  current.current = draft
  useEffect(() => registry?.register(id, () => ({ ...current.current, visible: () => !!element.current && !element.current.closest('[hidden]') && element.current.getClientRects().length > 0 })), [registry, id])
  useEffect(() => { registry?.changed() }, [registry, draft.fingerprint, draft.busy])
  return element
}
