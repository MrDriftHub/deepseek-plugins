/**
 * Pure draft helpers shared by the browser half and its tests: the editor's
 * whitespace projection, and whether a Host trigger menu may own Tab.
 * @module prompt-enhancer/draft
 */

/**
 * Compare two drafts ignoring the editor's whitespace projection.
 * @param a - first draft.
 * @param b - second draft.
 * @returns whether both carry the same words.
 */
export function sameDraft(a: string, b: string): boolean {
  return a.replace(/\s+/gu, ' ').trim() === b.replace(/\s+/gu, ' ').trim()
}

/**
 * Detect a draft that belongs to the Host's `/` or `@` completion surface, where
 * Tab settles the highlighted entry and must not be repurposed.
 * @param text - the current draft.
 * @returns whether a trigger menu may own Tab.
 */
export function hasOpenTrigger(text: string): boolean {
  if (text.trimStart().startsWith('/')) return true
  return /(?:^|\s)@[^\s]*$/u.test(text)
}

/** The built-in instructions a prompt field falls back to. */
export interface PromptDefaults {
  readonly system: string
  readonly suggest: string
}

/**
 * The text a Tab press adopts into one prompt field: the dimmed built-in
 * instruction when the field is empty, otherwise undefined so Tab keeps moving
 * focus.
 * @param key - settings field key.
 * @param current - the field's current draft value.
 * @param defaults - built-in instructions resolved from the Host.
 * @returns text to write, or undefined when Tab stays a navigation key.
 */
export function adoptDefaultPrompt(key: string, current: string, defaults: PromptDefaults): string | undefined {
  if (current !== '') return undefined
  if (key === 'systemPrompt') return defaults.system === '' ? undefined : defaults.system
  if (key === 'suggestPrompt') return defaults.suggest === '' ? undefined : defaults.suggest
  return undefined
}

/** Everything that determines whether a suggestion can start. */
export interface SuggestionGate {
  readonly trigger: 'hover' | 'click'
  /** The pointer rests inside the composer. */
  readonly hovering: boolean
  /** Current draft text. */
  readonly draft: string
  /** Attachments already on the draft. */
  readonly attachments: number
  /** Another request holds the seat. */
  readonly busy: boolean
  /** The deployment allows hover suggestions. */
  readonly enabled: boolean
}

/**
 * Whether a hover or explicit click may start a suggestion request.
 * @param gate - pointer, draft, attachment, and configuration state.
 * @returns true when the composer is empty and idle.
 */
export function maySuggest(gate: SuggestionGate): boolean {
  return (gate.trigger === 'click' || (gate.enabled && gate.hovering))
    && !gate.busy && gate.attachments === 0 && gate.draft.trim() === ''
}

/** Everything the Tab gate reads. */
export interface TabGate {
  readonly key: string
  readonly shiftKey: boolean
  readonly ctrlKey: boolean
  readonly altKey: boolean
  readonly metaKey: boolean
  readonly composing: boolean
  /** The event target sits inside the composer card. */
  readonly insideComposer: boolean
  readonly draft: string
  readonly busy: boolean
  readonly enabled: boolean
}

/**
 * Whether the enhancer claims one key press as its own.
 * @param gate - key, modifier, focus, draft, and configuration state.
 * @returns true when the press must become a rewrite instead of focus movement.
 */
export function claimsTab(gate: TabGate): boolean {
  if (gate.key !== 'Tab' || gate.busy || !gate.enabled) return false
  if (gate.shiftKey || gate.ctrlKey || gate.altKey || gate.metaKey || gate.composing) return false
  if (!gate.insideComposer) return false
  const text = gate.draft
  if (text.trim() === '' || hasOpenTrigger(text)) return false
  return true
}

/** Everything the empty-composer Tab gate reads. */
export interface PreviewTabGate {
  readonly key: string
  readonly shiftKey: boolean
  readonly ctrlKey: boolean
  readonly altKey: boolean
  readonly metaKey: boolean
  readonly composing: boolean
  /** The event target sits inside the composer card. */
  readonly insideComposer: boolean
  /** Current draft text; a pending suggestion is adopted only into an empty draft. */
  readonly draft: string
  /** The dimmed suggestion currently previewed over the composer. */
  readonly preview: string
  readonly busy: boolean
  readonly enabled: boolean
}

/**
 * Whether Tab adopts the previewed suggestion as an editable draft.
 *
 * The suggestion is never written by the hover request itself: it stays a
 * preview until this gate lets one Tab press insert it. A blank or absent
 * preview leaves Tab to the Host's own focus traversal.
 * @param gate - key, modifier, focus, draft, preview, and configuration state.
 * @returns true when the press must insert the preview instead of moving focus.
 */
export function adoptsSuggestionOnTab(gate: PreviewTabGate): boolean {
  if (gate.key !== 'Tab' || gate.busy || !gate.enabled) return false
  if (gate.shiftKey || gate.ctrlKey || gate.altKey || gate.metaKey || gate.composing) return false
  if (!gate.insideComposer) return false
  if (gate.draft.trim() !== '') return false
  return gate.preview.trim() !== ''
}
