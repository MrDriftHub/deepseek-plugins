import { useId, useRef, type ChangeEvent, type KeyboardEvent } from 'react'
import type { Translate } from '../locales/messages'

interface Props {
  t: Translate; label: string; value: string; example: string; hint: string; max: number
  error?: string; disabled: boolean; change: (value: string) => void
}

export function PromptEditor({ t, label, value, example, hint, max, error, disabled, change }: Props) {
  const id = useId()
  const field = useRef<HTMLTextAreaElement | null>(null)
  const dialog = useRef<HTMLDialogElement | null>(null)
  function fill() {
    if (disabled || value || !example) return
    change(example)
    field.current?.focus()
  }
  function insert(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (value || !example || event.key !== 'Tab' || event.shiftKey || event.ctrlKey || event.altKey ||
        event.metaKey || event.repeat || event.nativeEvent.isComposing) return
    event.preventDefault()
    event.stopPropagation()
    fill()
  }
  const input = {
    placeholder: example, value, disabled, maxLength: max, 'aria-invalid': !!error,
    onKeyDown: insert, onChange: (event: ChangeEvent<HTMLTextAreaElement>) => change(event.currentTarget.value),
  }
  return <div className="prompt-field">
    <div className="prompt-field-title"><label htmlFor={id}>{label}</label>
      <button type="button" aria-label={t('settings.expand') + label}
        onClick={() => dialog.current?.showModal()} disabled={disabled}>
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" aria-hidden="true">
          <path d="M9 2h5v5m0-5L9 7M7 14H2V9m0 5 5-5" />
        </svg>
      </button>
    </div>
    <textarea id={id} ref={field} aria-describedby={id + '-hint'} {...input} />
    <div id={id + '-hint'} className="prompt-hint">
      {error ? <span role="alert" className="prompt-error">{error}</span> : <span>{hint}</span>}
      {value || !example ? <span>{value.length} / {max}</span> :
        <button type="button" disabled={disabled} onClick={fill}><kbd>Tab</kbd> {t('settings.fill')}</button>}
    </div>
    <dialog ref={dialog} aria-label={label}>
      <div className="prompt-field-title"><label htmlFor={id + '-large'}>{label}</label>
        <button type="button" onClick={() => dialog.current?.close()}>{t('settings.done')}</button></div>
      <textarea id={id + '-large'} {...input} />
      <div className="prompt-hint"><span>{error || hint}</span><span>{value.length} / {max}</span></div>
    </dialog>
  </div>
}
