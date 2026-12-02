/** Compact upload dialog with native file inputs and an optional icon preview. */
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { MAX_ICON_BYTES, MAX_PACKAGE_BYTES, type MarketIcon, type MarketPublish } from '../contract.ts'
import { failureKey, publishSkill } from './api.ts'
import type { MarketKey, MarketTranslate } from './locales.ts'
import { MarketToast, useMarketToast } from './MarketToast.tsx'

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const

function iconType(value: string): value is MarketIcon['type'] {
  return IMAGE_TYPES.some(type => type === value)
}

function encodeFile(file: File, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    const abort = () => { reader.abort() }
    reader.onloadend = () => {
      signal.removeEventListener('abort', abort)
      if (typeof reader.result !== 'string') reject(reader.error ?? new Error('File reading cancelled'))
      else resolve(reader.result.slice(reader.result.indexOf(',') + 1))
    }
    signal.throwIfAborted()
    signal.addEventListener('abort', abort, { once: true })
    reader.readAsDataURL(file)
  })
}

/**
 * Select the package and publish it using the current authentication session.
 * @param props Localized labels, focus return target, and completion actions.
 * @returns The active upload form.
 */
export function UploadDialog({ trigger, t, onClose, onPublished }: {
  trigger: HTMLButtonElement
  t: MarketTranslate
  onClose(): void
  onPublished(): void
}) {
  const titleId = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const packageInput = useRef<HTMLInputElement>(null)
  const iconInput = useRef<HTMLInputElement>(null)
  const request = useRef<AbortController | null>(null)
  const [archive, setArchive] = useState<File>()
  const [icon, setIcon] = useState<{ file: File; type: MarketIcon['type'] }>()
  const [preview, setPreview] = useState<string>()
  const [error, setError] = useState<MarketKey>()
  const [notice, setNotice] = useMarketToast()
  const [busy, setBusy] = useState(false)

  useLayoutEffect(() => {
    const element = dialog.current
    if (!element) return
    element.showModal()
    element.querySelector<HTMLButtonElement>('[data-market-first]')?.focus()
    return () => {
      if (element.open) element.close()
      if (trigger.isConnected) trigger.focus()
    }
  }, [trigger])
  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => {
    if (!icon) { setPreview(undefined); return }
    const url = URL.createObjectURL(icon.file)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [icon])

  function chooseArchive(file: File): void {
    setNotice(undefined)
    if (file.size > MAX_PACKAGE_BYTES) { setArchive(undefined); setError('packageSize'); return }
    if (!/\.zip$/i.test(file.name) || !file.size) { setArchive(undefined); setError('invalidZip'); return }
    setArchive(file)
    setError(undefined)
  }

  function chooseIcon(file: File): void {
    setNotice(undefined)
    if (!iconType(file.type) || !file.size || file.size > MAX_ICON_BYTES) { setError('invalidIcon'); return }
    setIcon({ file, type: file.type })
    setError(undefined)
  }

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault()
    if (!archive || request.current) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setError(undefined)
    setNotice(undefined)
    try {
      const [zip, iconBytes] = await Promise.all([
        encodeFile(archive, controller.signal),
        icon && encodeFile(icon.file, controller.signal),
      ])
      const payload: MarketPublish = { filename: archive.name, zip,
        ...(icon && iconBytes !== undefined ? { icon: { type: icon.type, bytes: iconBytes } } : {}),
      }
      await publishSkill(payload, controller.signal)
      if (!controller.signal.aborted) onPublished()
    } catch (error) {
      if (!controller.signal.aborted) setNotice({ key: failureKey(error, 'publishFailed'), error: true })
    } finally {
      request.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  const initial = archive ? Array.from(archive.name.trim())[0]?.toUpperCase() ?? '—' : '—'
  return <dialog ref={dialog} className="dsh-market-upload" aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); if (!busy) onClose() }}
    onClick={event => { if (event.target === event.currentTarget && !busy) onClose() }}>
    <form className="dsh-market-upload-form" onSubmit={event => { void submit(event) }} aria-busy={busy}>
      <div className="dsh-market-upload-header">
        <h2 id={titleId}>{t('uploadSkill')}</h2>
        <button type="button" className="dsh-market-close" aria-label={t('close')} disabled={busy} onClick={onClose}>
          <svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
            <path strokeLinecap="round" d="m5 5 10 10M15 5 5 15" />
          </svg>
        </button>
      </div>
      <div className="dsh-market-upload-fields">
        <span>{t('skillPackage')}</span>
        <div className="dsh-market-field">
          <span className="dsh-market-file-icon" aria-hidden="true">
            <svg width="19" height="19" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4">
              <path strokeLinejoin="round" d="M5 2.5h7l3.5 3.5v11.5H5zM12 2.5V6h3.5M8 5h2M8 8h2M8 11h2M8 14h2" />
            </svg>
          </span>
          <span className="dsh-market-field-value" title={archive?.name}>{archive?.name ?? t('chooseZip')}</span>
          <input ref={packageInput} type="file" accept=".zip,application/zip" hidden aria-label={t('skillPackage')}
            disabled={busy} onChange={event => {
              const file = event.currentTarget.files?.[0]
              event.currentTarget.value = ''
              if (file) chooseArchive(file)
            }} />
          <button type="button" className="dsh-market-field-action" data-market-first="" disabled={busy}
            aria-label={t(archive ? 'replace' : 'chooseZip')} onClick={() => packageInput.current?.click()}>{t(archive ? 'replace' : 'upload')}</button>
        </div>
        <span>{t('icon')}</span>
        <div className="dsh-market-field">
          <span className="dsh-market-file-icon dsh-market-preview" aria-hidden="true">
            {preview ? <img src={preview} alt="" /> : initial}
          </span>
          <input ref={iconInput} type="file" accept={IMAGE_TYPES.join(',')} hidden aria-label={t('uploadIcon')}
            disabled={busy} onChange={event => {
              const file = event.currentTarget.files?.[0]
              event.currentTarget.value = ''
              if (file) chooseIcon(file)
            }} />
          <button type="button" className="dsh-market-field-action" aria-label={t('uploadIcon')}
            disabled={busy} onClick={() => iconInput.current?.click()}>{t(icon ? 'replace' : 'upload')}</button>
        </div>
      </div>
      {error && <p className="dsh-market-error" role="alert">{t(error)}</p>}
      <footer className="dsh-market-actions">
        <button type="button" className="dsh-market-button" disabled={busy} onClick={onClose}>{t('cancel')}</button>
        <button type="submit" className="dsh-market-button dsh-market-primary" disabled={!archive || busy}>{t(busy ? 'publishing' : 'publish')}</button>
      </footer>
    </form>
    <MarketToast notice={notice} t={t} />
  </dialog>
}
