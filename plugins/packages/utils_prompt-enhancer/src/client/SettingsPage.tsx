/**
 * The plugin's Settings page, registered into the Settings dialog's
 * `settings.section` slot. The Host serves these values from the entry's
 * volatile fields, so one revision-fenced mutation saves them and the running
 * route picks them up on its next request.
 *
 * The global model options come from the same official Host catalog as the composer.
 * @module prompt-enhancer/client/SettingsPage
 */
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { adoptDefaultPrompt, type PromptDefaults } from '../draft'
import { Picker } from './Picker'
import { readEnhancerConfig, requestFailureKey } from './api'
import type { Translate } from './locales'
import { showNotice } from './notice'
import { usePermissionValue, type PermissionHandle } from './permission'
import type { ChangeEvent, KeyboardEvent, ReactElement } from 'react'
import type { ModelOption, ModelOptionsFace } from './models'

/** One editable field's presentation. */
interface FieldSpec {
  readonly key: string
  readonly kind: 'text' | 'textarea' | 'number' | 'toggle'
  readonly label: string
  readonly min?: number
  readonly max?: number
  readonly step?: number
}

/** The Host-published state of this entry's settings namespace. */
export interface SettingsSnapshot {
  readonly status: 'loading' | 'ready' | 'unavailable'
  readonly value?: Record<string, unknown>
  readonly revision?: number
  readonly writable: boolean
}

/** One atomic field write. */
interface FieldOp {
  readonly op: 'set'
  readonly path: readonly string[]
  readonly value: unknown
}

/** The Host-backed form face passed through the section's inject seat. */
export interface SettingsFormFace {
  getSnapshot(): SettingsSnapshot
  subscribe(listener: () => void): () => void
  mutate(ops: readonly FieldOp[], expectedRevision?: number): Promise<boolean>
}

/** Props of the settings section entry. */
export interface EnhancerSettingsProps {
  readonly form: SettingsFormFace
  /** Reads the configured model routes from shared client state. */
  readonly models: ModelOptionsFace
  readonly t: Translate
  /** Live capability snapshot; without `manage` the section renders nothing. */
  readonly permission?: PermissionHandle
}

/** Draft input values: booleans for switches, raw strings for everything else. */
type Draft = Record<string, string | boolean>

/** Selector value of one model option. */
function modelKey(option: { readonly provider: string; readonly model: string }): string {
  return `${option.provider}::${option.model}`
}

/**
 * Render the settings page against the Host's live form.
 * @param props - the form face, the model-state reader, and the locale seat.
 * @returns the settings page.
 */
export function EnhancerSettings({ form, models, t, permission }: EnhancerSettingsProps): ReactNode {
  const manage = usePermissionValue(permission, 'manage')
  const state = useSyncExternalStore(form.subscribe, form.getSnapshot, form.getSnapshot)
  // Without the management capability the section renders nothing; registration
  // is already gated, and this keeps the page safe after a live revocation.
  if (!manage) return null
  return <SettingsForm state={state} mutate={form.mutate} models={models} t={t} />
}

/** The editable form itself. */
function SettingsForm({ state, mutate, models, t }: {
  readonly state: SettingsSnapshot
  readonly mutate: SettingsFormFace['mutate']
  readonly models: ModelOptionsFace
  readonly t: Translate
}): ReactElement {
  const [draft, setDraft] = useState<Draft>({})
  const [busy, setBusy] = useState(false)
  const [defaults, setDefaults] = useState<PromptDefaults>({ system: '', suggest: '' })
  const { status: modelStatus, options } = useSyncExternalStore(models.subscribe, models.getSnapshot, models.getSnapshot)

  // The built-in instructions are the textareas' dimmed placeholders: an empty
  // field means the Host uses exactly that text.
  useEffect(() => {
    const controller = new AbortController()
    void readEnhancerConfig(controller.signal).then((config) => {
      if (controller.signal.aborted) return
      setDefaults({ system: config.systemPromptDefault, suggest: config.suggestPromptDefault })
    }, () => {})
    return () => { controller.abort() }
  }, [])

  const fields = useMemo<readonly FieldSpec[]>(() => [
    { key: 'systemPrompt', kind: 'textarea', label: t('settings.systemPrompt') },
    { key: 'suggestPrompt', kind: 'textarea', label: t('settings.suggestPrompt') },
    { key: 'provider', kind: 'text', label: t('settings.model') },
    { key: 'model', kind: 'text', label: t('settings.model') },
    { key: 'reasoningEffort', kind: 'text', label: t('settings.reasoningEffort') },
    { key: 'hoverSuggest', kind: 'toggle', label: t('settings.hoverSuggest') },
    { key: 'hoverDelayMs', kind: 'number', label: t('settings.hoverDelayMs'), min: 500, max: 30_000, step: 100 },
    { key: 'enhanceOnTab', kind: 'toggle', label: t('settings.enhanceOnTab') },
    { key: 'maxSuggestChars', kind: 'number', label: t('settings.maxSuggestChars'), min: 20, max: 500, step: 10 },
    { key: 'includeHistory', kind: 'toggle', label: t('settings.includeHistory') },
    { key: 'historyMessages', kind: 'number', label: t('settings.historyMessages'), min: 0, max: 20, step: 1 },
    { key: 'historyMessageChars', kind: 'number', label: t('settings.historyMessageChars'), min: 100, max: 4000, step: 100 },
    { key: 'maxInputChars', kind: 'number', label: t('settings.maxInputChars'), min: 100, max: 100_000, step: 100 },
    { key: 'maxOutputTokens', kind: 'number', label: t('settings.maxOutputTokens'), min: 128, max: 8192, step: 64 },
    { key: 'temperature', kind: 'number', label: t('settings.temperature'), min: 0, max: 2, step: 0.1 },
    { key: 'timeoutMs', kind: 'number', label: t('settings.timeoutMs'), min: 1000, max: 120_000, step: 1000 },
  ], [t])

  const accepted = state.value
  const acceptedDraft = useMemo(() => accepted === undefined ? undefined : toDraft(accepted), [accepted])
  // Re-seed the draft whenever the Host publishes accepted values: a save, a
  // reset elsewhere, or the first read of the namespace.
  useEffect(() => {
    if (state.status !== 'ready' || acceptedDraft === undefined) return
    setDraft(acceptedDraft)
  }, [state.status, state.revision, acceptedDraft])

  useEffect(() => {
    if (state.status !== 'ready') return
    if (modelStatus === 'error') showNotice(t('settings.modelLoadFailed'), 'error')
    if (modelStatus === 'partial') showNotice(t('settings.modelPartial'), 'error')
  }, [state.status, modelStatus, t])

  if (state.status === 'loading') return (
    <div className="dpe-cfg" role="status" aria-label={t('settings.loading')}>
      <div className="dpe-cfg-grid" aria-hidden="true">
        {fields.filter(field => field.key !== 'model').map(field => (
          <div key={field.key} className="dpe-cfg-row dpe-cfg-skeleton" data-kind={field.kind}>
            <span className="dpe-cfg-skeleton-label" />
            <span className="dpe-cfg-skeleton-control" />
          </div>
        ))}
      </div>
      <div className="dpe-cfg-actions" aria-hidden="true">
        <span className="dpe-cfg-skeleton-control dpe-cfg-skeleton-action" />
        <span className="dpe-cfg-skeleton-control dpe-cfg-skeleton-action" />
      </div>
    </div>
  )
  if (state.status === 'unavailable') return <p className="dpe-cfg-empty" role="alert">{t('settings.unavailable')}</p>

  const dirty = buildOps(fields, draft, accepted)
  const hasDraftChanges = acceptedDraft !== undefined && Object.entries(draft).some(([key, value]) => {
    const fallback = typeof value === 'boolean' ? false : ''
    return value !== (acceptedDraft[key] ?? fallback)
  })
  const readOnly = !state.writable
  const selectedKey = typeof draft.provider === 'string' && typeof draft.model === 'string' && draft.provider !== '' && draft.model !== ''
    ? `${draft.provider}::${draft.model}`
    : ''
  const selected = options.find(option => modelKey(option) === selectedKey)
  const loadingModels = modelStatus === 'idle' || modelStatus === 'loading'
  const noModels = modelStatus === 'ready' && options.length === 0

  const set = (key: string, value: string | boolean): void => {
    setDraft(current => ({ ...current, [key]: value }))
  }

  const pickModel = (value: string): void => {
    if (value === '') {
      setDraft(current => ({ ...current, provider: '', model: '', reasoningEffort: '' }))
      return
    }
    const option = options.find(candidate => modelKey(candidate) === value)
    if (option === undefined) return
    setDraft(current => ({ ...current, provider: option.provider, model: option.model, reasoningEffort: '' }))
  }

  const save = (): void => {
    if (busy || readOnly || dirty.ops.length === 0) return
    if (dirty.invalid !== undefined) {
      showNotice(t('settings.invalidNumber', { field: dirty.invalid }), 'error')
      return
    }
    setBusy(true)
    void mutate(dirty.ops, state.revision).then((acceptedWrite) => {
      showNotice(t(acceptedWrite ? 'settings.saved' : 'settings.failed'), acceptedWrite ? 'info' : 'error')
    }, (reason: unknown) => {
      showNotice(t(requestFailureKey(reason, 'settings.failed')), 'error')
    }).finally(() => { setBusy(false) })
  }

  const cancel = (): void => {
    if (!busy && acceptedDraft !== undefined) setDraft(acceptedDraft)
  }

  return (
    <div className="dpe-cfg">
      <div className="dpe-cfg-grid">
        {fields.map(field => {
          if (field.key === 'model') return null
          if (field.key === 'provider') {
            return (
              <div key="model" className="dpe-cfg-row" data-kind="select">
                <div className="dpe-cfg-head">
                  <label className="dpe-cfg-label" htmlFor="dpe-cfg-model">{t('settings.model')}</label>
                </div>
                <div className="dpe-cfg-head">
                  <Picker
                    id="dpe-cfg-model"
                    value={selectedKey}
                    disabled={readOnly || busy || loadingModels}
                    ariaLabel={t('settings.model')}
                    fallbackLabel={loadingModels ? t('settings.modelLoading')
                      : modelStatus === 'error' ? String(draft.model ?? '')
                        : t('settings.modelUnavailable', { model: String(draft.model ?? '') })}
                    onChange={pickModel}
                    options={[
                      { value: '', label: loadingModels ? t('settings.modelLoading') : t('settings.followDefault') },
                      ...options.map(option => ({ value: modelKey(option), label: option.name })),
                    ]}
                  />
                  {noModels ? <span className="dpe-cfg-hint">{t('settings.modelEmpty')}</span> : null}
                </div>
              </div>
            )
          }
          if (field.key === 'reasoningEffort') {
            return (
              <div key="reasoningEffort" className="dpe-cfg-row" data-kind="select">
                <div className="dpe-cfg-head">
                  <label className="dpe-cfg-label" htmlFor="dpe-cfg-effort">{t('settings.reasoningEffort')}</label>
                </div>
                <Picker
                  id="dpe-cfg-effort"
                  value={typeof draft.reasoningEffort === 'string' ? draft.reasoningEffort : ''}
                  disabled={readOnly || busy || selected === undefined || selected.efforts.length === 0}
                  ariaLabel={t('settings.reasoningEffort')}
                  onChange={(next) => { set('reasoningEffort', next) }}
                  options={[
                    { value: '', label: t('settings.effortDefault') },
                    ...(selected?.efforts ?? []).map(effort => ({ value: effort.id, label: effort.name })),
                  ]}
                />
              </div>
            )
          }
          return (
            <div key={field.key} className="dpe-cfg-row" data-kind={field.kind}>
              <div className="dpe-cfg-head">
                <label className="dpe-cfg-label" htmlFor={`dpe-cfg-${field.key}`}>{field.label}</label>
              </div>
              {field.kind === 'toggle'
                ? (
                  <button
                    id={`dpe-cfg-${field.key}`}
                    type="button"
                    role="switch"
                    aria-checked={draft[field.key] === true}
                    aria-label={field.label}
                    className="dpe-cfg-switch"
                    disabled={readOnly || busy}
                    onClick={() => { set(field.key, draft[field.key] !== true) }}
                  >
                    <span className="dpe-cfg-knob" />
                  </button>
                )
                : field.kind === 'textarea'
                  ? (
                    <textarea
                      id={`dpe-cfg-${field.key}`}
                      className="dpe-cfg-input dpe-cfg-textarea"
                      rows={4}
                      spellCheck={false}
                      value={typeof draft[field.key] === 'string' ? draft[field.key] as string : ''}
                      placeholder={placeholderFor(field.key, defaults) || t('settings.emptyUsesDefault')}
                      disabled={readOnly || busy}
                      onChange={(event: ChangeEvent<HTMLTextAreaElement>) => { set(field.key, event.target.value) }}
                      onKeyDown={(event: KeyboardEvent<HTMLTextAreaElement>) => {
                        // Tab on an empty prompt adopts the dimmed built-in text
                        // as a real, editable value; otherwise Tab keeps moving focus.
                        if (event.key !== 'Tab' || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return
                        const adopted = adoptDefaultPrompt(field.key, String(draft[field.key] ?? ''), defaults)
                        if (adopted === undefined) return
                        event.preventDefault()
                        set(field.key, adopted)
                      }}
                    />
                  )
                  : (
                    <input
                      id={`dpe-cfg-${field.key}`}
                      className="dpe-cfg-input"
                      type={field.kind === 'number' ? 'number' : 'text'}
                      inputMode={field.kind === 'number' ? 'numeric' : undefined}
                      min={field.min}
                      max={field.max}
                      step={field.step}
                      spellCheck={false}
                      value={typeof draft[field.key] === 'string' ? draft[field.key] as string : ''}
                      disabled={readOnly || busy}
                      onChange={(event: ChangeEvent<HTMLInputElement>) => { set(field.key, event.target.value) }}
                    />
                  )}
            </div>
          )
        })}
      </div>
      <div className="dpe-cfg-actions">
        <button type="button" className="dpe-cfg-cancel" disabled={!hasDraftChanges} aria-disabled={busy} onClick={cancel}>
          {t('settings.cancel')}
        </button>
        <button type="button" className="dpe-cfg-save" disabled={readOnly || dirty.ops.length === 0} aria-disabled={busy} aria-busy={busy} onClick={save}>
          {busy ? t('settings.saving') : t('settings.confirm')}
        </button>
      </div>
      {readOnly ? <p className="dpe-cfg-hint">{t('settings.readOnly')}</p> : null}
    </div>
  )
}

/** The built-in instruction shown as one textarea's dimmed placeholder. */
function placeholderFor(key: string, defaults: PromptDefaults): string {
  // The placeholder and the Tab-adopted text are the same built-in instruction.
  return adoptDefaultPrompt(key, '', defaults) ?? ''
}

/** Project accepted values into editable strings and switches. */
function toDraft(value: Record<string, unknown>): Draft {
  const draft: Draft = {}
  for (const [key, raw] of Object.entries(value)) {
    if (typeof raw === 'boolean') draft[key] = raw
    else draft[key] = raw === undefined || raw === null ? '' : String(raw)
  }
  return draft
}

/** Build the minimal write set, reporting the first field whose number does not parse. */
function buildOps(
  fields: readonly FieldSpec[],
  draft: Draft,
  accepted: Record<string, unknown> | undefined,
): { ops: FieldOp[]; invalid?: string } {
  const ops: FieldOp[] = []
  for (const field of fields) {
    const raw = draft[field.key]
    if (raw === undefined) continue
    const before = accepted?.[field.key]
    if (field.kind === 'toggle') {
      if (raw !== true && raw !== false) continue
      if (raw !== (before === true)) ops.push({ op: 'set', path: [field.key], value: raw })
      continue
    }
    const text = typeof raw === 'string' ? raw : ''
    if (field.kind === 'number') {
      const current = typeof before === 'number' ? before : Number(before)
      if (text.trim() === '') continue
      const next = Number(text)
      if (!Number.isFinite(next)) return { ops, invalid: field.label }
      if (next !== current) ops.push({ op: 'set', path: [field.key], value: next })
      continue
    }
    const current = typeof before === 'string' ? before : before === undefined ? '' : String(before)
    if (text !== current) ops.push({ op: 'set', path: [field.key], value: text })
  }
  return { ops }
}
