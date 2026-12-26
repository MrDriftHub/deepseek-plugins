import { useEffect, useId, useState } from 'react'
import type { ReactNode } from 'react'
import { parseCapacity } from './DeepSeekModelsEditor.tsx'
import type { CapacityField } from './useModelRows.ts'
import type { ModelsOperations } from '../../api/operations.ts'
import type { ModelsKey } from '../../i18n/locales.ts'
import styles from '../ModelsSection.module.css'

type Draft = Record<string, unknown>
type Capacity = Partial<Record<CapacityField, number>>
export interface CatalogDefaults {
  byId: ReadonlyMap<string, Capacity>
  fallback: Capacity
  /** Direct DeepSeek replaces the complete row. pi-ai inherits omitted fields by ID. */
  direct?: boolean
}

export const customDefaults: CatalogDefaults = { byId: new Map(), fallback: {} }

/** A provider-only lookup reads the installed catalog. Endpoint discovery remains an explicit action. */
export function useInstalledCatalog(provider: string | undefined, operations: ModelsOperations) {
  const [result, setResult] = useState<{ provider: string; models: Map<string, Capacity> | null }>()
  useEffect(() => {
    if (!provider) return
    let active = true
    const failed = () => { if (active) setResult({ provider, models: null }) }
    void operations.discoverModels('llm-pi-ai', { provider }).then(answer => {
      if (!active) return
      if (answer.kind === 'refused') return failed()
      const models = new Map<string, Capacity>()
      for (const { id, contextWindow, maxTokens } of answer.models) models.set(id, { contextWindow, maxTokens })
      setResult({ provider, models })
    }, failed)
    return () => { active = false }
  }, [provider, operations])
  return provider && result?.provider === provider ? result.models : undefined
}

/** Keep a sparse pi-ai override when the administrator only changes capacity.
 * Adding, removing or renaming a model explicitly replaces the served list. */
export function updateCatalog(draft: Draft, models: Draft[], installed?: ReadonlyMap<string, Capacity>): Draft {
  const next = { ...draft }
  if (installed?.size && !Array.isArray(draft.models)) {
    const ids = [...installed.keys()]
    if (models.length === ids.length && models.every((model, i) => model.id === ids[i])) {
      const overrides = models.flatMap(({ id, ...fields }) => Object.keys(fields).length ? [[id, fields]] : [])
      if (overrides.length) next.modelOverrides = Object.fromEntries(overrides)
      else delete next.modelOverrides
      return next
    }
  }
  if (installed?.size) delete next.modelOverrides
  next.models = models
  return next
}

export function capacityDefaults(model: Draft, catalog: CatalogDefaults): Capacity {
  const entry = catalog.byId.get(String(model.id))
  return {
    contextWindow: catalog.direct && model.contextWindow === undefined ? catalog.fallback.contextWindow : entry?.contextWindow ?? catalog.fallback.contextWindow,
    maxTokens: catalog.direct && model.maxTokens === undefined ? catalog.fallback.maxTokens : entry?.maxTokens ?? catalog.fallback.maxTokens,
  }
}

export function capacityError(model: Draft, catalog: CatalogDefaults): ModelsKey | undefined {
  const defaults = capacityDefaults(model, catalog)
  const win = model.contextWindow ?? defaults.contextWindow
  // A pi-ai catalog cap is advisory. Only explicit output settings are request defaults.
  const out = model.maxTokens ?? (catalog.direct ? defaults.maxTokens : undefined)
  if (win !== undefined && (typeof win !== 'number' || !Number.isSafeInteger(win) || win < 2)) return 'modelContextInvalid'
  if (out !== undefined && (typeof out !== 'number' || !Number.isSafeInteger(out) || out <= 0)) return 'modelMaxTokensInvalid'
  if (typeof win === 'number' && typeof out === 'number' && out >= win) return 'modelCapacityInvalid'
  return undefined
}

function parse(text: string) {
  const raw = text.trim()
  return parseCapacity(/^\d{1,3}(,\d{3})+$/.test(raw) ? raw.replaceAll(',', '') : raw)
}

export function ModelCapacity({ model, defaults, disabled, t, onChange }: {
  model: Draft
  defaults: CatalogDefaults
  disabled: boolean
  t(key: ModelsKey): string
  onChange(model: Draft): void
}): ReactNode {
  const id = useId()
  const [editing, setEditing] = useState<{ field: CapacityField; text: string }>()
  const invalid = capacityError(model, defaults)
  const fallback = capacityDefaults(model, defaults)
  return <div className={styles['capacityFields']}>
    {(['contextWindow', 'maxTokens'] as const).map(field => {
      const value = model[field], hint = fallback[field]
      const inherited = defaults.direct && value === hint
      const display = value === undefined || inherited ? '' : typeof value === 'number' ? value.toLocaleString('en-US') : String(value)
      const fieldId = id + '-' + field
      const error = invalid && (field === 'contextWindow') === (invalid === 'modelContextInvalid') ? t(invalid) : undefined
      return <div className={styles['capacityField']} key={field}>
        <label htmlFor={fieldId}>{t(field)}</label>
        <div className={styles['capacityInput']}>
          <input className={styles['input']} type="text" inputMode="numeric" autoComplete="off" id={fieldId}
            disabled={disabled} placeholder={hint?.toLocaleString('en-US') ?? t(field === 'contextWindow' ? 'contextWindowPlaceholder' : 'maxTokensPlaceholder')}
            value={editing?.field === field ? editing.text : display}
            aria-invalid={!!error} aria-describedby={error ? fieldId + '-error' : undefined}
            onFocus={event => {
              // Format before selecting so the browser's selection survives React's commit.
              const text = display ? String(value) : ''
              event.currentTarget.value = text
              event.currentTarget.select()
              setEditing({ field, text })
            }}
            onChange={event => {
              const text = event.target.value, parsed = parse(text)
              setEditing({ field, text })
              const next = { ...model }
              const original = defaults.direct ? defaults.byId.get(String(model.id))?.[field] : undefined
              if (parsed === undefined && original === undefined) delete next[field]
              else next[field] = parsed === undefined ? original : Number.isSafeInteger(parsed) ? parsed : text
              onChange(next)
            }}
            onBlur={() => setEditing(undefined)} />
          <span aria-hidden="true">Token</span>
        </div>
        {error && <span id={fieldId + '-error'} role="alert" className={styles['capacityError']}>{error}</span>}
      </div>
    })}
  </div>
}
