/**
 * The composer's enhancer seat. It owns the input gestures and no model access:
 *
 * - Hovering the empty composer for the configured dwell asks the Host for the
 *   message the author is most likely to send next. The reply is only a dimmed
 *   preview drawn over the composer: the draft is never touched by hover.
 * - Pressing Tab while that preview is showing inserts it as an editable draft.
 * - Clicking the sparkle button inserts a suggestion into an empty composer.
 *   Clicking it or pressing Tab over a nonblank draft rewrites that draft.
 *
 * Nothing is ever sent. The Host route returns text; `inputActions.setDraft`
 * writes it only after the user's own Tab or click, so the user reviews and
 * sends it themselves.
 * @module prompt-enhancer/client/EnhancerButton
 */
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  DEFAULT_CONFIG,
  EnhanceRequestError,
  enhancePrompt,
  readEnhancerConfig,
  requestFailureKey,
  suggestPrompt,
  type EnhancerConfig,
} from './api'
import { adoptsSuggestionOnTab, claimsTab, maySuggest, sameDraft } from '../draft'
import type { Translate } from './locales'
import { showNotice } from './notice'
import { usePermissionValue, type PermissionHandle } from './permission'
import { Tooltip } from './Tooltip'
import type { WorkspaceContext } from './session-context'

/** The per-Session input state the seat reads. */
interface InputState {
  readonly draft: string
  readonly attachmentIds: readonly string[]
}

/** The stable input action the seat calls. */
interface InputActions {
  setDraft(text: string): void
}

/** Standard Session-scope slot props plus the injected Session identity and locale seat. */
export interface EnhancerSeatProps {
  readonly sessionId: string
  readonly useInput: <T>(selector: (state: InputState) => T) => T
  readonly inputActions: InputActions
  readonly t: Translate
  /** Live capability snapshot; revocation hides the seat and cancels requests. */
  readonly permission?: PermissionHandle
  readonly getWorkspaceContext: (sessionId: string, config: EnhancerConfig) => Promise<WorkspaceContext>
}

/** Which gesture currently holds the seat. */
type Busy = 'enhance' | 'hover' | 'click' | null

/**
 * The composer card is the Host's e2e anchor for the whole input capsule. The
 * seat uses it only as a hit-test region for hover and keyboard ownership; it
 * never reads or restyles the card's contents.
 */
const COMPOSER_CARD = '[data-composer-card]'

/** Give the Host deadline time to reach the client before cancelling the request. */
const HOST_TIMEOUT_GRACE_MS = 1000

/**
 * The seat's own glyph. It is inline so the dynamic bundle keeps no non-baseline
 * browser import, and it inherits the button's current color.
 * @param props - whether the glyph rotates for a running request.
 * @returns the sparkle SVG.
 */
function SparkleIcon({ spinning }: { readonly spinning: boolean }) {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      className={spinning ? 'dpe-spin' : undefined}
    >
      <path d="M7 1.5l1.35 3.4L11.75 6.25 8.35 7.6 7 11l-1.35-3.4L2.25 6.25 5.65 4.9 7 1.5z" fill="currentColor" />
      <path d="M12.4 9.6l.72 1.78 1.78.72-1.78.72-.72 1.78-.72-1.78-1.78-.72 1.78-.72.72-1.78z" fill="currentColor" opacity="0.72" />
    </svg>
  )
}

/**
 * Find the editable field in the current composer's card.
 */
function composerField(card: Element | null): HTMLElement | null {
  if (card === null) return null
  const editable = 'textarea:not([disabled], [readonly]), [contenteditable="true"]'
  const field = card.querySelector('[data-composer-input]') ?? card.querySelector(editable)
  return field instanceof HTMLElement && field.matches(editable) && field.getAttribute('aria-disabled') !== 'true'
    ? field : null
}

/**
 * The composer's enhancer seat.
 * @param props - Session identity, input state/actions, and the locale seat.
 * @returns the sparkle button, the dimmed suggestion preview, and notices.
 */
export function EnhancerButton({ sessionId, useInput, inputActions, t, permission, getWorkspaceContext }: EnhancerSeatProps) {
  const draft = useInput(state => state.draft)
  const attachmentCount = useInput(state => state.attachmentIds.length)
  const allowed = usePermissionValue(permission, 'use')
  const seat = useRef<HTMLSpanElement | null>(null)
  const inputActionsRef = useRef(inputActions)
  inputActionsRef.current = inputActions
  const currentCard = (): Element | null => seat.current?.closest(COMPOSER_CARD) ?? null

  const draftRef = useRef(draft)
  draftRef.current = draft
  const attachmentsRef = useRef(attachmentCount)
  attachmentsRef.current = attachmentCount
  const sessionRef = useRef(sessionId)
  sessionRef.current = sessionId
  const tRef = useRef(t)
  tRef.current = t

  const mounted = useRef(true)
  const previousSession = useRef(sessionId)
  const configRef = useRef<EnhancerConfig>(DEFAULT_CONFIG)
  const hoverInside = useRef(false)
  const suggestedForHover = useRef(false)
  const hoverTimer = useRef<number | undefined>(undefined)
  const suggestAbort = useRef<AbortController | null>(null)
  const enhanceAbort = useRef<AbortController | null>(null)
  const busyRef = useRef<Busy>(null)
  const previewRef = useRef('')

  const [busy, setBusy] = useState<Busy>(null)
  /** The dimmed suggestion. It is never the draft. */
  const [preview, setPreview] = useState('')

  const markBusy = (value: Busy): void => {
    busyRef.current = value
    setBusy(value)
  }

  const clearHoverTimer = (): void => {
    if (hoverTimer.current === undefined) return
    window.clearTimeout(hoverTimer.current)
    hoverTimer.current = undefined
  }

  /** Show a suggestion as a dimmed preview; the draft stays untouched. */
  const showPreview = (text: string): void => {
    if (composerField(currentCard()) === null) return
    previewRef.current = text
    setPreview(text)
  }

  /** Drop the preview; a later Tab keeps the Host's own focus behaviour. */
  const clearPreview = (): void => {
    if (previewRef.current === '') return
    previewRef.current = ''
    setPreview('')
  }

  const insertSuggestion = (text: string): void => {
    suggestedForHover.current = true
    clearPreview()
    inputActionsRef.current.setDraft(text)
  }

  const withWorkspace = async (signal: AbortSignal, run: (context: WorkspaceContext) => Promise<string>): Promise<string> => {
    const id = sessionRef.current
    const context = await getWorkspaceContext(id, configRef.current)
    signal.throwIfAborted()
    if (id !== sessionRef.current) throw new DOMException('Session changed', 'AbortError')
    return run(context)
  }

  /** Rewrite the current draft; the only path the button and Tab share. */
  const runEnhance = (): void => {
    if (busyRef.current !== null) return
    const before = draftRef.current
    if (before.trim() === '') return
    clearPreview()
    const controller = new AbortController()
    enhanceAbort.current = controller
    markBusy('enhance')

    const attachments = attachmentsRef.current
    void withWorkspace(controller.signal, context => enhancePrompt(context, before, attachments, controller.signal)).then((next) => {
      if (!mounted.current || controller.signal.aborted) return
      // Typing during the call wins: never overwrite words the user just entered.
      if (draftRef.current !== before && !sameDraft(draftRef.current, before)) {
        showNotice(tRef.current('status.changed'), 'info')
        return
      }
      if (next === '') {
        showNotice(tRef.current('status.failed'), 'error')
        return
      }
      // The composer itself is the result surface: no notice for a successful
      // replacement, so the tool row never changes shape.
      inputActionsRef.current.setDraft(next)
    }, (reason: unknown) => {
      if (!mounted.current || controller.signal.aborted) return
      showNotice(tRef.current(requestFailureKey(reason, 'status.failed')), 'error')
    }).finally(() => {
      if (enhanceAbort.current !== controller) return
      enhanceAbort.current = null
      if (mounted.current) markBusy(null)
    })
  }

  /** Hover previews a suggestion. An explicit click puts it into the draft. */
  const runSuggestion = (trigger: 'hover' | 'click'): void => {
    if (!mounted.current) return
    if (trigger === 'hover' && (suggestedForHover.current || previewRef.current !== '')) return
    if (!maySuggest({
      trigger,
      hovering: hoverInside.current,
      draft: draftRef.current,
      attachments: attachmentsRef.current,
      busy: busyRef.current !== null,
      enabled: configRef.current.hoverSuggest,
    })) return

    if (trigger === 'click' && previewRef.current !== '') {
      insertSuggestion(previewRef.current)
      return
    }

    const controller = new AbortController()
    let timedOut = false
    const timer = window.setTimeout(() => {
      timedOut = true
      controller.abort()
    }, configRef.current.timeoutMs + HOST_TIMEOUT_GRACE_MS)
    suggestAbort.current = controller
    markBusy(trigger)

    void withWorkspace(controller.signal, context => suggestPrompt(context, controller.signal)).then((text) => {
      if (!mounted.current || controller.signal.aborted) return
      // The pointer can leave after the request starts. Draft changes still take precedence.
      if (draftRef.current.trim() !== '' || attachmentsRef.current > 0) return
      suggestedForHover.current = true
      if (text.trim() === '') {
        showNotice(tRef.current('status.noSuggestion'), 'info')
        return
      }
      if (trigger === 'click') insertSuggestion(text)
      else showPreview(text)
    }, (reason: unknown) => {
      if (!mounted.current) return
      // An abort the user caused (typing, switching sessions) stays silent; a timeout or a
      // Host failure answers at once instead of leaving the seat spinning.
      if (controller.signal.aborted && !timedOut) return
      if (reason instanceof EnhanceRequestError && reason.code === 'output_empty') {
        showNotice(tRef.current('status.noSuggestion'), 'info')
        return
      }
      const timeout = timedOut || (reason instanceof EnhanceRequestError && reason.code === 'timeout')
      showNotice(tRef.current(timeout ? 'status.suggestTimeout' : requestFailureKey(reason, 'status.suggestFailed')), 'error')
    }).finally(() => {
      window.clearTimeout(timer)
      if (suggestAbort.current !== controller) return
      suggestAbort.current = null
      if (mounted.current) markBusy(null)
    })
  }

  const scheduleHover = (): void => {
    const config = configRef.current
    if (!config.hoverSuggest) return
    clearHoverTimer()
    hoverTimer.current = window.setTimeout(() => {
      hoverTimer.current = undefined
      runSuggestion('hover')
    }, config.hoverDelayMs)
  }

  useEffect(() => {
    mounted.current = true
    const configAbort = new AbortController()
    const applyConfig = (next: EnhancerConfig): void => {
      if (configAbort.signal.aborted) return
      configRef.current = next
      if (next.hoverSuggest) return
      clearHoverTimer()
      if (busyRef.current === 'hover') suggestAbort.current?.abort()
      clearPreview()
    }
    void readEnhancerConfig(configAbort.signal).then(applyConfig, () => {
      // Keep the conservative defaults; the seat still works.
    })

    // A Settings write reaches the Host immediately while this seat keeps the
    // switches it read at mount, so re-read them when the page regains focus.
    const refreshConfig = (): void => {
      if (configAbort.signal.aborted) return
      void readEnhancerConfig(configAbort.signal).then(applyConfig, () => {})
    }
    window.addEventListener('focus', refreshConfig)

    const onPointerOver = (event: Event): void => {
      const target = event.target
      const card = currentCard()
      if (!(target instanceof Element) || card === null || target.closest(COMPOSER_CARD) !== card) return
      if (seat.current?.contains(target)) {
        hoverInside.current = false
        clearHoverTimer()
        return
      }
      if (hoverInside.current) return
      hoverInside.current = true
      suggestedForHover.current = false
      if (previewRef.current === '' && suggestAbort.current === null) scheduleHover()
    }

    const onPointerOut = (event: Event): void => {
      const target = event.target
      const card = currentCard()
      if (!(target instanceof Element) || card === null || target.closest(COMPOSER_CARD) !== card) return
      const next = event instanceof PointerEvent ? event.relatedTarget : null
      if (next instanceof Node && card.contains(next)) return
      hoverInside.current = false
      clearHoverTimer()
    }

    // Tab is the Host's focus traversal and its completion-menu commit key. The
    // seat consumes it only inside the composer: a pending preview inserts, a
    // nonblank draft rewrites, everything else stays navigation.
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented) return
      const target = event.target
      const field = composerField(currentCard())
      const insideComposer = field !== null && target instanceof Node && field.contains(target)
      const modifiers = {
        key: event.key,
        shiftKey: event.shiftKey,
        ctrlKey: event.ctrlKey,
        altKey: event.altKey,
        metaKey: event.metaKey,
        composing: event.isComposing,
        insideComposer,
        draft: draftRef.current,
        busy: busyRef.current !== null,
      }
      const candidate = previewRef.current
      if (adoptsSuggestionOnTab({ ...modifiers, preview: candidate, enabled: attachmentsRef.current === 0 })) {
        event.preventDefault()
        event.stopPropagation()
        insertSuggestion(candidate)
        return
      }
      if (!claimsTab({ ...modifiers, enabled: configRef.current.enhanceOnTab })) return
      event.preventDefault()
      event.stopPropagation()
      runEnhance()
    }

    document.addEventListener('pointerover', onPointerOver)
    document.addEventListener('pointerout', onPointerOut)
    window.addEventListener('keydown', onKeyDown, true)

    return () => {
      mounted.current = false
      configAbort.abort()
      window.removeEventListener('focus', refreshConfig)
      document.removeEventListener('pointerover', onPointerOver)
      document.removeEventListener('pointerout', onPointerOut)
      window.removeEventListener('keydown', onKeyDown, true)
      clearHoverTimer()
      suggestAbort.current?.abort()
      enhanceAbort.current?.abort()
    }
  }, [])

  // A session switch reuses this seat: never let one session's suggestion or
  // rewrite land in another session's draft.
  useEffect(() => {
    if (previousSession.current === sessionId) return
    previousSession.current = sessionId
    suggestAbort.current?.abort()
    enhanceAbort.current?.abort()
    clearHoverTimer()
    hoverInside.current = false
    suggestedForHover.current = false
    clearPreview()
    markBusy(null)
  }, [sessionId])

  // Typing or adding an attachment invalidates a suggestion for the empty composer.
  useEffect(() => {
    if (draft.trim() === '' && attachmentCount === 0) return
    clearHoverTimer()
    suggestAbort.current?.abort()
    clearPreview()
  }, [draft, attachmentCount])

  // Revocation hides the seat and drops anything already in flight or previewed.
  useEffect(() => {
    if (allowed) return
    clearHoverTimer()
    suggestAbort.current?.abort()
    enhanceAbort.current?.abort()
    clearPreview()
    markBusy(null)
  }, [allowed])

  const hasWords = draft.trim() !== ''
  // One hint at every moment: the feature's name.
  const label = t('button.label')

  if (!allowed) return null

  const previewContainer = preview === '' ? null : composerField(currentCard())?.parentElement ?? null
  return (
    <span ref={seat} className="dpe-wrap">
      {previewContainer === null ? null : createPortal(
        <span className="dpe-ghost" aria-hidden="true">{preview}</span>, previewContainer,
      )}
      <Tooltip label={label}>
        <button
          type="button"
          className="dpe-button"
          aria-label={label}
          disabled={busy !== null || (!hasWords && attachmentCount > 0)}
          onClick={() => {
            clearHoverTimer()
            if (draftRef.current.trim() !== '') runEnhance()
            else runSuggestion('click')
          }}
        >
          <SparkleIcon spinning={busy !== null} />
        </button>
      </Tooltip>
    </span>
  )
}
