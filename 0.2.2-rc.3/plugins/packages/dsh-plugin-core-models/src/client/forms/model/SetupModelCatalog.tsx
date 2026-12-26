import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { IconChevronDownOutlineRegular, IconPlusOutlineRegular, IconTrashOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { LlmModelDiscoveryRequest } from '@deepseek-ai/dsh-api-remotes/client'
import type { ModelsKey } from '../../i18n/locales.ts'
import type { useOllamaCatalog } from '../provider/useOllamaCatalog.ts'
import type { ModelsOperations } from '../../api/operations.ts'
import { useModelFormToast } from '../../components/form-toast.tsx'
import { EditorDraftContext, type ModelSelection } from '../editor-drafts.tsx'
import { ModelCapacity, type CatalogDefaults } from './ModelCapacity.tsx'
import styles from '../ModelsSection.module.css'

interface SetupModelCatalogProps {
  explicitModels?: boolean
  focusModel?: { id: string }
  models: readonly Record<string, unknown>[]
  capacity?: CatalogDefaults
  ollama?: ReturnType<typeof useOllamaCatalog>
  catalogStatus?: 'loading' | 'failed' | 'ready'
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

export function SetupModelCatalog(props: SetupModelCatalogProps) {
  const selection = useContext(EditorDraftContext)?.selection
  if (!selection) return <CatalogFields {...props} />
  return <SelectedModel {...props} selection={selection} />
}

// Only the selected row is editable. Preserve the other published IDs, their
// order and capability fields when the underlying provider commits its list.
function SelectedModel({ selection, ...props }: SetupModelCatalogProps & { selection: ModelSelection }) {
  const { row, groups, onValidityChange } = selection
  const { models, probe, catalogStatus, onChange } = props
  const [editedIndex, setEditedIndex] = useState<number>()
  const ref = useRef<HTMLDivElement>(null)
  const published = groups.find(group => group.provider === probe.provider)?.models ?? []
  const initial = row ? models.findIndex(model => model.id === row.id) : -1
  const index = editedIndex ?? initial
  const selected = models[index]
  const id = typeof selected?.id === 'string' ? selected.id.trim() : ''
  const duplicate = !!id && (published.some(model => model.id === id && model.id !== row?.id)
    || (props.explicitModels && models.some((model, i) => i !== index && model.id === id)))
  const ready = !catalogStatus || catalogStatus === 'ready'
  const missing = !!row && ready && !selected
  const valid = ready && !!id && !duplicate && !missing

  useLayoutEffect(() => {
    if (!ref.current?.closest('[hidden]')) onValidityChange(valid)
  })

  function change(next: readonly Record<string, unknown>[]) {
    if (!next[0]) return
    if (index >= 0) {
      setEditedIndex(index)
      onChange(models.map((model, i) => i === index ? next[0]! : model))
    } else {
      // An unconfigured provider can supply an entire discovery catalog.
      // Only add the requested ID, keeping any existing published models.
      const previous = props.explicitModels ? models
        : published.map(item => models.find(model => model.id === item.id) ?? { id: item.id })
      setEditedIndex(previous.length)
      onChange([...previous, next[0]])
    }
  }
  return <div ref={ref}>
    {missing ? <p role="alert" className={styles['loadError']}>该模型已不可用，请刷新模型列表。</p> :
      <CatalogFields {...props} single models={selected ? [selected] : []} onChange={change} />}
    {duplicate && <p role="alert" className={styles['loadError']}>{props.t('modelIdDuplicate')}</p>}
  </div>
}

function CatalogFields({ single, models, focusModel, inherited, capacity, ollama, catalogStatus, onChange, onReset, canClearToDefault, probe, probeBlocked, operations, t, disabled, onBusyChange }: SetupModelCatalogProps & { single?: boolean }): ReactNode {
  const id = useId(), label = id + '-label', generation = useRef(0)
  const catalog = useRef<HTMLDivElement>(null)
  const listBox = useRef<HTMLDivElement>(null)
  const optionsBox = useRef<HTMLDivElement>(null)
  const focusRow = useRef<number>()
  const [pending, setPending] = useState<number>()
  const [menu, setMenu] = useState<{ row: number; ids: string[] }>()
  const [toast, notify] = useModelFormToast()
  const { settingsNs, provider, baseURL, api, apiKey } = probe
  const rows = models.length > 0 ? models : [{}]
  const ids = new Set<string>()

  // Keep the draft and its indices intact. Only reorder the rendered rows,
  // so edits, including a change of ID, still target the original model.
  const [first, setFirst] = useState<number>()
  const order = rows.map((_, index) => index)
  if (first !== undefined && first > 0 && first < rows.length) order.unshift(...order.splice(first, 1))
  useLayoutEffect(() => {
    if (!focusModel || catalogStatus !== 'ready') {
      setFirst(undefined)
      return
    }
    const index = models.findIndex(model => model.id === focusModel.id)
    setFirst(index < 0 ? undefined : index)
    setMenu(undefined)
    if (index < 0) notify('当前草稿中没有该模型，请检查模型目录。')
  }, [focusModel, catalogStatus])

  useLayoutEffect(() => {
    const container = listBox.current
    if (!focusModel || first === undefined || !container) return
    const input = container.querySelector<HTMLInputElement>('input')
    if (!input || input.value !== focusModel.id) return
    container.scrollTop = 0
    container.closest('.' + styles['settingsBody'])?.scrollTo({ top: 0 })
    input.focus({ preventScroll: true })
    input.scrollIntoView({ block: 'nearest' })
  }, [first, focusModel])

  useLayoutEffect(() => {
    const container = listBox.current, index = focusRow.current
    if (!container || index === undefined) return
    focusRow.current = undefined
    const entry = container.children[index]
    if (!entry) return
    entry.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true })
    const frame = container.getBoundingClientRect(), bounds = entry.getBoundingClientRect()
    if (bounds.top < frame.top || bounds.height > frame.height) container.scrollTop += bounds.top - frame.top
    else if (bounds.bottom > frame.bottom) container.scrollTop += bounds.bottom - frame.bottom
  }, [models])

  // An endpoint list can open from the last visible row. Keep it in the picker DOM
  // for keyboard and blur handling, but above the scrolling list's clipping boundary.
  useLayoutEffect(() => {
    const options = optionsBox.current, picker = options?.parentElement, container = listBox.current
    if (!capacity || !menu || !options || !picker || !container) return
    const win = options.ownerDocument.defaultView
    if (!win) return
    const floating = typeof options.showPopover === 'function'
    if (floating) {
      options.setAttribute('popover', 'manual')
      options.showPopover()
    }
    const place = () => {
      const box = picker.getBoundingClientRect(), clip = container.getBoundingClientRect()
      if (box.bottom <= clip.top || box.top >= clip.bottom) { setMenu(undefined); return }
      const below = (floating ? win.innerHeight : clip.bottom) - box.bottom - 6
      const above = box.top - (floating ? 0 : clip.top) - 6
      const up = clip.bottom - box.bottom < 186 && above > 100 || below < 186 && above > below
      options.style.maxHeight = Math.max(40, Math.min(186, up ? above : below)) + 'px'
      if (floating) {
        options.style.left = box.left + 'px'
        options.style.width = box.width + 'px'
        options.style.top = (up ? box.top - options.offsetHeight - 4 : box.bottom + 4) + 'px'
      } else {
        options.style.inset = up ? 'auto 0 calc(100% + 4px)' : 'calc(100% + 4px) 0 auto'
      }
    }
    place()
    win.addEventListener('scroll', place, true)
    win.addEventListener('resize', place)
    return () => {
      win.removeEventListener('scroll', place, true)
      win.removeEventListener('resize', place)
      if (floating && options.matches(':popover-open')) options.hidePopover()
    }
  }, [menu, !!capacity])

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
    if (capacity) {
      const changed = rows.map((model, index) => {
        if (index !== row || model.id === value) return model
        // A different model ID must not inherit the previous model's capacity or modalities.
        return { ...inherited?.find(item => item.id === value), id: value }
      })
      onChange(changed)
      return
    }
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
      else if (ollama) {
        const ids = ollama.accept(result.models)
        if (ids.length) setMenu({ row, ids })
      } else if (result.models.length === 0) notify(t('fetchEmpty'))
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
      event.stopPropagation()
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
      <span id={label} className={styles['fieldLabel']}>{single ? '模型 ID' : t('models')}</span>
      {catalogStatus === 'loading' ? <div role="status" aria-label={t('loading')} aria-busy="true" className={styles['catalogSkeleton']} />
        : catalogStatus === 'failed' ? <div className={styles['loadError']} role="alert">{t('fetchFailed')}</div>
        : <div className={styles['catalogRows']} ref={listBox}>
      {order.map((row, position) => {
        const model = rows[row]!
        const menuId = id + '-list-' + row
        const open = menu?.row === row
        const value = typeof model.id === 'string' ? model.id : ''
        const error = !capacity || !models.length ? undefined : !value.trim() ? t('modelIdRequired')
          : ids.has(value.trim()) ? t('modelIdDuplicate') : undefined
        ids.add(value.trim())
        const title = value || t('model') + ' ' + (position + 1)
        return (
          <div key={row} className={styles['setupPickerRow']} role="group" aria-label={title}>
            <div className={styles['setupPicker']} onKeyDown={navigateMenu}
              onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setMenu(undefined) }}>
              <input className={`${styles['input']} ${styles['setupModelId']}`} aria-label={t('modelId')} placeholder={t('modelId')}
                value={value} disabled={disabled} aria-invalid={!!error} aria-describedby={error ? menuId + '-error' : undefined}
                onChange={event => { setMenu(undefined); writeId(row, event.target.value) }} />
              <button type="button" className={styles['setupPickerToggle']} aria-label={t('fetchModels')}
                aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? menuId : undefined}
                aria-busy={pending === row} aria-disabled={pending !== undefined} title={t('fetchModels')} disabled={disabled}
                onClick={() => { void list(row) }}>
                {pending === row ? <span className={styles['setupPickerSpinner']} /> : <IconChevronDownOutlineRegular />}
              </button>
              {open ? (
                <div className={styles['setupPickerMenu']} role="listbox" aria-label={t('models')} id={menuId} ref={optionsBox}>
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
              aria-label={t('removeModel') + ' ' + title} title={t('removeModel')} disabled={disabled || pending !== undefined}
              onClick={() => {
                setMenu(undefined)
                if (first !== undefined && row <= first) setFirst(row === first ? undefined : first - 1)
                if (capacity) focusRow.current = Math.min(position, models.length - 2)
                onChange(models.filter((_model, index) => index !== row))
              }}><IconTrashOutlineRegular /></button> : null}
            {error && <span className={styles['capacityError']} id={menuId + '-error'} role="alert">{error}</span>}
            {capacity && <ModelCapacity model={model} defaults={capacity} disabled={disabled || !value.trim()} t={t}
              onChange={next => onChange(rows.map((item, index) => index === row ? next : item))} />}
          </div>
        )
      })}
      </div>}
      {!single && (!catalogStatus || catalogStatus === 'ready') && (models.length > 0 || (capacity && onReset)) ? <div className={styles['setupCatalogActions']}>
        {models.length > 0 &&
        <button type="button" className={styles['setupAddModel']} disabled={disabled || pending !== undefined || !models.every(model => typeof model.id === 'string' && model.id.trim())}
          onClick={() => {
            setMenu(undefined)
            if (capacity) focusRow.current = models.length
            onChange([...models, { id: '' }])
          }}><IconPlusOutlineRegular />{t('addModel')}</button>}
        {onReset ? <button type="button" className={styles['setupAddModel']} disabled={disabled || pending !== undefined}
          onClick={() => { setMenu(undefined); setFirst(undefined); if (listBox.current) listBox.current.scrollTop = 0; onReset() }}>{t('resetModels')}</button> : null}
      </div> : null}
      {toast}
    </div>
  )
}
