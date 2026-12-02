import { useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { IconChevronDownOutlineRegular, IconPlusOutlineRegular, IconTrashOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { LlmModelDiscoveryRequest } from '@deepseek-ai/dsh-api-remotes/client'
import type { ModelsKey } from './locales.ts'
import type { ModelsOperations } from './operations.ts'
import { useModelFormToast } from './form-toast.tsx'
import styles from './ModelsSection.module.css'

interface SetupModelCatalogProps {
  models: readonly Record<string, unknown>[]
  inherited?: readonly Record<string, unknown>[]
  onChange(models: Record<string, unknown>[]): void
  onReset?(): void
  canClearToDefault?: boolean
  probe: LlmModelDiscoveryRequest & { settingsNs: string }
  probeBlocked?: ModelsKey
  operations: ModelsOperations
  t(key: ModelsKey): string
  disabled: boolean
  onBusyChange(busy: boolean): void
}

export function SetupModelCatalog({ models, inherited, onChange, onReset, canClearToDefault, probe, probeBlocked, operations, t, disabled, onBusyChange }: SetupModelCatalogProps): ReactNode {
  const id = useId(), label = id + '-label', generation = useRef(0)
  const catalog = useRef<HTMLDivElement>(null)
  const [pending, setPending] = useState<number>()
  const [menu, setMenu] = useState<{ row: number; ids: string[] }>()
  const [toast, notify] = useModelFormToast()
  const { settingsNs, provider, baseURL, api, apiKey } = probe
  const rows = models.length > 0 ? models : [{}]

  // A response to an older credential or endpoint must never appear for the new one.
  useEffect(() => {
    setMenu(undefined)
    setPending(undefined)
    return () => { generation.current++ }
  }, [settingsNs, provider, baseURL, api, apiKey])
  useEffect(() => { onBusyChange(pending !== undefined) }, [pending, onBusyChange])
  useEffect(() => () => { onBusyChange(false) }, [onBusyChange])
  useEffect(() => {
    if (!menu) return
    const document = catalog.current?.ownerDocument
    const closeOutside = (event: PointerEvent): void => {
      if (!catalog.current?.contains(event.target as Node)) setMenu(undefined)
    }
    document?.addEventListener('pointerdown', closeOutside)
    return () => { document?.removeEventListener('pointerdown', closeOutside) }
  }, [menu])

  const writeId = (row: number, value: string, picked = false): void => {
    if (value === '' && models.length === 1 && canClearToDefault && onReset) {
      onReset()
      return
    }
    if (models.length === 0) {
      if (value === '') return
      const original = picked ? inherited?.find(model => model.id === value) : undefined
      onChange([{ ...original, id: value }])
      return
    }
    onChange(models.map((model, index) => index === row ? { ...model, id: value } : model))
  }

  const list = async (row: number): Promise<void> => {
    if (menu?.row === row) {
      setMenu(undefined)
      return
    }
    if (pending !== undefined) return
    notify()
    if (probeBlocked || !baseURL?.trim()) {
      notify(t(probeBlocked ?? 'fetchNeedsBaseUrl'))
      return
    }
    const current = ++generation.current
    setMenu(undefined)
    setPending(row)
    try {
      const result = await operations.discoverModels(settingsNs, { provider, baseURL, api, apiKey }, true)
      if (current !== generation.current) return
      if (result.kind === 'refused') notify(result.message)
      else if (result.models.length === 0) notify(t('fetchEmpty'))
      else setMenu({ row, ids: [...new Set(result.models.map(model => model.id))] })
    } catch {
      if (current === generation.current) notify(t('fetchNoMatches'))
    } finally {
      if (current === generation.current) setPending(undefined)
    }
  }

  function navigateMenu(event: KeyboardEvent<HTMLDivElement>): void {
    const options = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]')]
    if (event.key === 'Escape' && menu) {
      event.preventDefault()
      setMenu(undefined)
      event.currentTarget.querySelector<HTMLButtonElement>('[aria-haspopup]')?.focus()
    }
    if (options.length === 0 || event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const index = options.indexOf(event.target as HTMLButtonElement)
    const next = event.key === 'ArrowDown' ? (index + 1) % options.length : (index > 0 ? index - 1 : options.length - 1)
    options[next]?.focus()
  }

  return (
    <div ref={catalog} className={styles['setupCatalog']} role="group" aria-labelledby={label}>
      <span id={label} className={styles['fieldLabel']}>{t('models')}</span>
      {rows.map((model, row) => {
        const menuId = id + '-list-' + row
        const open = menu?.row === row
        const value = typeof model.id === 'string' ? model.id : ''
        return (
          <div key={row} className={styles['setupPickerRow']}>
            <div className={styles['setupPicker']} onKeyDown={navigateMenu}
              onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setMenu(undefined) }}>
              <input className={`${styles['input']} ${styles['setupModelId']}`} aria-label={t('modelId')} placeholder={t('modelId')}
                value={value} disabled={disabled} onChange={event => { writeId(row, event.target.value) }} />
              <button type="button" className={styles['setupPickerToggle']} aria-label={t('fetchModels')}
                aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? menuId : undefined}
                aria-busy={pending === row} aria-disabled={pending !== undefined} title={t('fetchModels')} disabled={disabled}
                onClick={() => { void list(row) }}>
                {pending === row ? <span className={styles['setupPickerSpinner']} /> : <IconChevronDownOutlineRegular />}
              </button>
              {open ? (
                <div className={styles['setupPickerMenu']} role="listbox" aria-label={t('models')} id={menuId}>
                  {menu.ids.map(modelId => (
                    <button type="button" key={modelId} role="option" aria-selected={modelId === value}
                      onClick={event => {
                        writeId(row, modelId, true)
                        event.currentTarget.closest('.' + styles['setupPicker'])?.querySelector<HTMLInputElement>('input')?.focus()
                        setMenu(undefined)
                      }}>{modelId}</button>
                  ))}
                </div>
              ) : null}
            </div>
            {models.length > 1 ? <button type="button" className={styles['iconButton']}
              aria-label={t('removeModel')} title={t('removeModel')} disabled={disabled || pending !== undefined}
              onClick={() => {
                setMenu(undefined)
                onChange(models.filter((_model, index) => index !== row))
              }}><IconTrashOutlineRegular /></button> : null}
          </div>
        )
      })}
      {models.length > 0 ? <div className={styles['setupCatalogActions']}>
        <button type="button" className={styles['setupAddModel']} disabled={disabled || pending !== undefined || !models.every(model => typeof model.id === 'string' && model.id.trim())}
          onClick={() => { setMenu(undefined); onChange([...models, { id: '' }]) }}><IconPlusOutlineRegular />{t('addModel')}</button>
        {onReset ? <button type="button" className={styles['setupAddModel']} disabled={disabled || pending !== undefined}
          onClick={() => { setMenu(undefined); onReset() }}>{t('resetModels')}</button> : null}
      </div> : null}
      {toast}
    </div>
  )
}
