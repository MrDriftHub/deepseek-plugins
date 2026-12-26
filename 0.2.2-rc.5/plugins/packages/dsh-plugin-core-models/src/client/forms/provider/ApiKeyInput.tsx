import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { EditorDraftContext } from '../editor-drafts.tsx'
import type { InputHTMLAttributes, ReactNode } from 'react'
import type { en } from '../../i18n/locales.ts'
import styles from '../ModelsSection.module.css'

const EYE_CONTOUR = 'M1.5 8C2.9 5.25 5.25 3.5 8 3.5C10.75 3.5 13.1 5.25 14.5 8C13.1 10.75 10.75 12.5 8 12.5C5.25 12.5 2.9 10.75 1.5 8Z'
const EYE_PATH = `${EYE_CONTOUR}M10 8C10 9.1 9.1 10 8 10C6.9 10 6 9.1 6 8C6 6.9 6.9 6 8 6C9.1 6 10 6.9 10 8Z`
const EYE_OFF_PATH = `${EYE_CONTOUR}M2.5 2.5L13.5 13.5`

/** Input attributes and section copy for the current credential draft. */
interface ApiKeyInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'type' | 'className' | 'autoComplete'> {
  readonly active?: boolean
  readonly savedProvider?: string
  readonly value: string
  readonly t: (key: keyof typeof en) => string
}

/** A saved key is a transient, read-only preview. Never merge it into the editor draft. */
export function ApiKeyInput({ value, t, active = true, savedProvider, ...props }: ApiKeyInputProps): ReactNode {
  const read = useContext(EditorDraftContext)?.selection?.revealApiKey
  const request = useRef<AbortController>()
  const [loading, setLoading] = useState(false)
  const [preview, setPreview] = useState<string>()
  const [showDraft, setShowDraft] = useState(false)
  const canRead = !!savedProvider && !!read
  const revealed = active && !props.disabled && (value ? showDraft : !!preview)
  const hide = useCallback(() => {
    request.current?.abort()
    request.current = undefined
    setPreview(undefined)
    setShowDraft(false)
    setLoading(false)
  }, [])

  useEffect(() => {
    hide()
    return () => request.current?.abort()
  }, [hide, active, savedProvider, props.disabled])

  useEffect(() => {
    if (!revealed && !loading) return
    const conceal = () => { if (document.hidden) hide() }
    const timer = setTimeout(hide, 30_000)
    document.addEventListener('visibilitychange', conceal)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', conceal)
    }
  }, [revealed, loading, hide])

  async function toggle() {
    if (revealed || request.current) return hide()
    if (value) return setShowDraft(true)
    if (!savedProvider || !read) return
    const pending = new AbortController()
    request.current = pending
    setLoading(true)
    try {
      const key = await read(savedProvider, pending.signal)
      if (!pending.signal.aborted && !document.hidden) setPreview(key)
    } catch {
      // The dialog handles permission loss and displays a sanitized error.
    } finally {
      if (request.current === pending) {
        request.current = undefined
        setLoading(false)
      }
    }
  }
  return (
    <div className={styles['keyInput']}>
      <input
        {...props}
        className={`${styles['input']} ${!props.readOnly ? styles['keyInputFilled'] : ''}`}
        type={revealed ? 'text' : 'password'}
        autoComplete="new-password"
        spellCheck={false}
        readOnly={props.readOnly || (revealed && !value)}
        value={revealed && !value ? preview : value}
        onChange={event => {
          hide()
          props.onChange?.(event)
        }}
      />
      {!props.readOnly && <button
        type="button"
        className={styles['keyToggle']}
        aria-label={t(revealed ? 'keyHide' : 'keyReveal')}
        aria-pressed={revealed}
        aria-busy={loading}
        disabled={props.disabled || !active || (!value && !canRead)}
        onClick={() => void toggle()}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinecap="round" aria-hidden="true">
          <path d={revealed ? EYE_OFF_PATH : EYE_PATH} />
        </svg>
      </button>}
    </div>
  )
}
