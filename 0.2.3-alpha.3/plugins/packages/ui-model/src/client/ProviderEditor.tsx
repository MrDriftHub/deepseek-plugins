/**
 * One provider's editor card, hand-written per adapter family: the primary
 * field is a single write-only **API key** input (the page never asks for an
 * environment-variable name — a typed key stores through `credentials/set`
 * under the profile's reference, deriving `<ROUTE>_API_KEY` when the profile
 * has none. The pi-ai profile records that derivation as `apiKeyEnv` only when
 * a key is entered; a blank key materializes a reference-free profile for
 * provider-native authentication);
 * the remaining fields carry the per-family settings (`baseURL` for
 * both families, DeepSeek's id/name/context-window model catalog, and the
 * display name and wire protocol of a pi-ai route the adapter does not ship —
 * the two fields the create card asked that route for, editable here for the
 * same reason).
 * Reasoning effort is deliberately absent: it is a per-MODEL capability, and
 * the models under one provider disagree about it, so a provider-scoped
 * control can only be set to a value some of them reject. The composer's
 * model picker offers each model its own levels; `cordis.patch.yml` keeps the
 * profile field for a deployment that knows its route. Everything else stays
 * owned by `cordis.patch.yml`. Profile edits land as minimal `settings.mutate`
 * path ops against the stored section — the card names only the fields it can
 * see instead of rebuilding the whole subtree from a partial descriptor.
 */

import { useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type { CredentialInfo, LlmNativeAuth, SettingsNamespaceView, SettingsPathOpView } from '@deepseek-ai/dsh-api-remotes/client'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import {
  DeepSeekModelsEditor, modelDrafts, validateDeepSeekModels,
} from './DeepSeekModelsEditor.tsx'
import type { DeepSeekModelsValidationFailure } from './DeepSeekModelsEditor.tsx'
import { apiKeyFailure } from './apiKey.ts'
import { EditorFooter } from './EditorFooter.tsx'
import { ModelListEditor } from './ModelListEditor.tsx'
import { SetupModelCatalog } from './SetupModelCatalog.tsx'
import { validateReasoningEfforts } from './ModelReasoningEfforts.tsx'
import type { ReasoningEffortsFailure } from './ModelReasoningEfforts.tsx'
import { CUSTOM_MODEL_PROTOCOLS } from '../identity.js'
import { deriveKeyRef, protocolChoices, reasoningLevelChoices } from './store.ts'
import { ProtocolSelect } from './ProtocolSelect.tsx'
import type { ModelsOperations } from './operations.ts'
import type { SettingsSchemaOperations } from './schema-operations.ts'
import type { en } from './locales.ts'
import { ApiKeyInput } from './ApiKeyInput.tsx'
import styles from './ModelsSection.module.css'
import { capacityError, updateCatalog, useInstalledCatalog, type CatalogDefaults } from './ModelCapacity.tsx'
import { useOllamaCatalog } from './useOllamaCatalog.ts'
import { useEditorDraft, useModelSettings } from './editor-drafts.tsx'
import { useModelFormToast } from './form-toast.tsx'

/** Per-adapter-family curated field sets (unknown namespaces get the hint alone). */
type EditorLayout = 'deepseek' | 'pi-ai' | 'unknown'



/** Props of {@link ProviderEditor}. */
export interface ProviderEditorProps {
  /** Provider route id. */
  provider: string
  /** Display name for the card title. */
  displayName: string
  /** Hide the title row (the add card renders its own provider select). */
  hideTitle?: boolean
  /** Use the setup wizard's concise labels and primary action. */
  compactSetup?: boolean
  hideActions?: boolean
  setupProtocol?: string
  setupProtocolMixed?: boolean
  setupOllama?: boolean
  active?: boolean
  focusModel?: { id: string }
  /**
   * Whether the adapter reports this route as hand-declared — absent from its
   * installed catalog. Such a route carries its own wire protocol, chosen when
   * it was created and editable here for the same reason; a catalog route's
   * models each carry theirs, so a route-level protocol there could only
   * override every one of them and the card does not offer it.
   */
  declared?: boolean
  /** The owning namespace view (schema, layers, secrets). */
  namespace: SettingsNamespaceView
  /** Settings-owned synchronous schema and immutable path operations. */
  schema: SettingsSchemaOperations
  /** Path from the section root to this provider's profile. */
  settingsPath: readonly string[]
  /** The Host operations this card writes and interrogates through. */
  operations: ModelsOperations
  /** Endpoint the route uses when its profile sets no `baseURL`; absent when the adapter reports none. */
  defaultBaseURL?: string
  /** Environment variables used by the provider to construct its endpoint. */
  baseURLEnv?: readonly string[]
  /** Authentication the route performs when its profile names no credential reference; absent when the adapter reports none. */
  nativeAuth?: LlmNativeAuth
  /** Redacted state of the profile's named credential reference, from the page snapshot. */
  credential?: CredentialInfo
  /** Redacted checks for the profile's named reference or the provider's native variables. */
  credentialChecks?: Readonly<Record<string, CredentialInfo>>
  /** Section copy. */
  t: (key: keyof typeof en) => string
  /** Disable writes (read-only settings provider). */
  readOnly: boolean
  /** Render only the credential field and actions, without provider settings. */
  credentialOnly?: boolean
  /** Require a newly entered credential before this editor can submit. */
  credentialRequired?: boolean
  /** Give the credential field initial focus when this editor mounts. */
  autoFocusCredential?: boolean
  /** Override the dismiss action copy. */
  cancelLabelKey?: keyof typeof en
  /** Override the idle commit action copy. */
  submitLabelKey?: keyof typeof en
  /** Override the in-flight commit action copy. */
  submitBusyLabelKey?: keyof typeof en
  /** Close the editor; `changed` reports whether an Apply committed. */
  onClose: (changed: boolean) => void
  /** Called on a credential form submission before the save starts. */
  onSubmitCredential?: () => void
  /**
   * Called once per change with whether the apply or the model list's
   * endpoint interrogation is in flight, so the owner can hold its surface
   * still.
   */
  onBusyChange?: (busy: boolean) => void
}

/** A user-section subtree as a plain draft object (absent → empty). */
function draftAt(
  schema: SettingsSchemaOperations,
  namespace: SettingsNamespaceView,
  path: readonly string[],
): Record<string, unknown> {
  const subtree = schema.getPath(namespace.user, path)
  if (typeof subtree !== 'object' || subtree === null || Array.isArray(subtree)) return {}
  return structuredClone(subtree) as Record<string, unknown>
}

/**
 * The minimal path ops carrying `after` over `before`, both as the card sees
 * them. Only keys the card observed are named; fields absent from both sides
 * produce no op, which is why edits are path-addressed rather than a rebuilt
 * section.
 * @param base - path of the edited subtree inside the user section.
 * @param before - the subtree as loaded, or undefined when it is new.
 * @param after - the subtree as edited.
 * @returns ordered set/unset ops; empty when nothing changed.
 */
export function pathOps(
  base: readonly string[],
  before: unknown,
  after: Record<string, unknown>,
): SettingsPathOpView[] {
  const previous = typeof before === 'object' && before !== null && !Array.isArray(before)
    ? before as Record<string, unknown>
    : {}
  const ops: SettingsPathOpView[] = []
  for (const [key, value] of Object.entries(after)) {
    if (JSON.stringify(previous[key]) === JSON.stringify(value)) continue
    ops.push({ op: 'set', path: [...base, key], value: value as JsonValue })
  }
  for (const key of Object.keys(previous)) {
    if (!(key in after)) ops.push({ op: 'unset', path: [...base, key] })
  }
  return ops
}

/** The editor layout the owning namespace selects. */
function layoutOf(ns: string): EditorLayout {
  if (ns === 'llm-deepseek') return 'deepseek'
  if (ns === 'llm-pi-ai') return 'pi-ai'
  return 'unknown'
}

/** The credential reference this profile resolves keys through. */
function refFor(
  schema: SettingsSchemaOperations,
  namespace: SettingsNamespaceView,
  path: readonly string[],
  provider: string,
): string {
  const profile = schema.getPath(namespace.value, path)
  const named = typeof profile === 'object' && profile !== null
    ? (profile as { apiKeyEnv?: unknown }).apiKeyEnv
    : undefined
  return typeof named === 'string' && named.length > 0 ? named : deriveKeyRef(provider)
}

/**
 * Render one provider's editing card.
 * @param props - the addressed profile plus wire faces and copy.
 * @returns the editor card.
 */
export function ProviderEditor(props: ProviderEditorProps): ReactNode {
  const { namespace, schema, settingsPath, operations, t } = props
  const [draft, setDraft] = useState<Record<string, unknown>>(() => draftAt(schema, namespace, settingsPath))
  const [editedBaseURL, setEditedBaseURL] = useState(false)
  const [keyDraft, setKeyDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [listBusy, setListBusy] = useState(false)
  const { onBusyChange } = props
  useEffect(() => { onBusyChange?.(busy || listBusy) }, [busy, listBusy, onBusyChange])
  const [toast, notify] = useModelFormToast()
  // A settings success advances both retry baselines immediately. Keeping the
  // derived fields in the draft prevents a pushed namespace refresh from
  // turning them into deletions when the following credential write is retried.
  const [committedOriginal, setCommittedOriginal] = useState<unknown>(
    () => schema.getPath(namespace.user, settingsPath),
  )
  const [expectedRevision, setExpectedRevision] = useState(() => namespace.revision)
  const root = useMemo(() => schema.rehydrate(namespace.schema), [namespace.schema, schema])
  const node = useMemo(() => schema.nodeAtPath(root, settingsPath), [root, schema, settingsPath])
  const fallback = schema.getPath(namespace.value, settingsPath)
  const disabled = props.readOnly || busy
  const layout = layoutOf(namespace.ns)
  const keyRef = refFor(schema, namespace, settingsPath, props.provider)
  // The same schema read the create card makes, so the choices offered here
  // and there cannot drift apart: both come from the adapter's own `Config`.
  // Only the pi-ai layout has a per-route protocol for the read to find, and
  // it rehydrates the whole section schema, so the other layouts skip it.
  const protocols = useMemo(
    () => layout === 'pi-ai' ? protocolChoices(namespace, schema) : [],
    [layout, namespace, schema],
  )

  const stringAt = (source: unknown, key: string): string | undefined => {
    const value = schema.getPath(source, [key])
    return typeof value === 'string' && value.trim().length > 0 ? value : undefined
  }
  const setField = (key: string, next: string | undefined): void => {
    // A value of nothing but whitespace is cleared, not stored: `stringAt`
    // already reports it as absent, so the field would otherwise render empty
    // while the draft still carried the spaces into `cordis.patch.yml`, where
    // both adapters would accept that non-empty string as a real value.
    const value = next === undefined || next.trim().length === 0 ? undefined : next
    setDraft(current => value === undefined
      ? schema.deletePath(current, [key])
      : schema.setPath(current, [key], value))
  }

  // The model list is validated by the same per-row checker for both families,
  // so a bad row is named by its position rather than by a blanket message.
  // Only a hand-declared pi-ai route's rows edit reasoning levels — the one
  // model list with no installed catalog behind it — so only there are the
  // levels read and the declarations checked.
  const reasoningLevels = useMemo(
    () => layout === 'pi-ai' && props.declared === true ? reasoningLevelChoices(namespace, schema) : [],
    [layout, props.declared, namespace, schema],
  )
  const editsReasoning = reasoningLevels.length > 0
  const validateModels = (value: unknown): DeepSeekModelsValidationFailure | ReasoningEffortsFailure | undefined =>
    validateDeepSeekModels(value) ?? (editsReasoning ? validateReasoningEfforts(value) : undefined)
  const settings = useModelSettings()
  const ollama = useOllamaCatalog(props.setupOllama && props.compactSetup ? props.provider : undefined,
    props.active !== false, stringAt(committedOriginal, 'baseURL') ?? props.defaultBaseURL ?? '', draft, operations, notify)
  const catalogProvider = settings && !ollama && layout === 'pi-ai' && !props.declared ? props.provider : undefined
  const installed = useInstalledCatalog(catalogProvider, operations)
  const direct = layout === 'deepseek'
  const inherited = modelDrafts(schema.getPath(namespace.base, [...settingsPath, 'models'])
    ?? schema.nodeAtPath(root, [...settingsPath, 'models'])?.meta.default)
  const defaultContextWindow = schema.getPath(fallback, ['defaultContextWindow'])
  const defaultMaxTokens = schema.getPath(fallback, [direct ? 'maxTokens' : 'defaultMaxTokens'])
  const capacity: CatalogDefaults | undefined = ollama ? ollama.defaults : settings ? {
    direct, byId: installed ?? new Map(inherited.map(m => [String(m.id), {
      contextWindow: typeof m.contextWindow === 'number' ? m.contextWindow : undefined,
      maxTokens: typeof m.maxTokens === 'number' ? m.maxTokens : undefined,
    }])),
    fallback: {
      contextWindow: typeof defaultContextWindow === 'number' ? defaultContextWindow : undefined,
      maxTokens: typeof defaultMaxTokens === 'number' ? defaultMaxTokens : undefined,
    },
  } : undefined
  const customModels = schema.getPath(draft, ['models'])
  const modelsOverridden = schema.hasPath(draft, ['models'])
  const models = modelsOverridden ? modelDrafts(customModels) : inherited
  const shownModels = ollama ? ollama.models : installed && !models.length && !modelsOverridden
    ? [...installed.keys()].map(id => ({ id, ...schema.getPath(draft, ['modelOverrides', id]) as Record<string, unknown> }))
    : models
  const capacityFailure = capacity && shownModels.map(model => capacityError(model, capacity)).find(Boolean)
  const modelFailure = validateModels(ollama ? ollama.models : customModels)
  const keyFailure = apiKeyFailure(keyDraft)
  // What a probe or a write must carry: the typed key with paste whitespace
  // removed. A blank field yields an empty string, which both call sites read
  // as "no key supplied" rather than as a key — that is how a card whose
  // provider already has a stored key is edited without re-entering it.
  const keyValue = keyDraft.trim()
  const credentialFailure = props.credentialRequired === true && keyValue.length === 0 ? 'keyRequired' : keyFailure
  const modelValidationFailure = props.credentialOnly !== true && modelFailure !== undefined
    ? `${t('model')} ${String(modelFailure.index + 1)}: ${t(modelFailure.key)}`
    : capacityFailure ? t(capacityFailure)
    : undefined
  const providerApi = stringAt(draft, 'api')
  const editedEndpoint = stringAt(draft, 'baseURL')
  const protocolRequired = props.compactSetup && props.setupProtocolMixed && editedEndpoint !== undefined && providerApi === undefined
  const addressRequired = props.compactSetup && props.setupProtocolMixed && providerApi !== undefined
    && providerApi !== props.setupProtocol && editedEndpoint === undefined
  const validationFailure = credentialFailure !== undefined ? t(credentialFailure)
    : ollama?.invalid ?? (protocolRequired ? t('customApiRequired') : addressRequired ? t('fetchNeedsBaseUrl') : modelValidationFailure)
  // What the form currently shows, which is what an interrogation must ask:
  // an edited-but-unsaved endpoint, and a key typed but not yet stored.
  const protocolOptions = props.compactSetup
    ? protocols.filter(protocol => CUSTOM_MODEL_PROTOCOLS.some(supported => supported === protocol) || protocol === providerApi)
    : protocols
  const probeApi = providerApi ?? props.setupProtocol
  const probeBaseURL = ollama?.url ?? editedEndpoint ?? (editedBaseURL ? undefined : stringAt(fallback, 'baseURL') ?? (props.compactSetup ? props.defaultBaseURL : undefined))
  const probe = {
    settingsNs: namespace.ns,
    // Naming the route lets an adapter that already describes it answer from
    // its own registry — better metadata, no network call, no endpoint needed.
    provider: props.provider,
    ...probeBaseURL === undefined ? {} : { baseURL: probeBaseURL },
    ...probeApi === undefined ? {} : { api: probeApi },
    ...keyValue.length === 0 ? {} : { apiKey: keyValue },
  }
  /**
   * The write for this card, or a failure message. Every edit travels as
   * path ops against the STORED section: the draft comes from the redacted
   * descriptor, so a wholesale replace rebuilt from it could delete fields
   * outside the card. Ops name only the fields this card can see.
   */
  const applyOnce = async (): Promise<string | undefined> => {
    const ns = namespace.ns
    // A pi-ai profile names the conventional reference only when this page is
    // about to store a key. Otherwise the provider keeps its native auth path.
    const profile = ollama ? ollama.profile() : layout === 'pi-ai' && props.compactSetup && (!props.setupProtocolMixed || providerApi === props.setupProtocol)
      && editedEndpoint === undefined && probeBaseURL
      ? schema.setPath(draft, ['baseURL'], probeBaseURL) : draft
    const next = layout === 'pi-ai' && stringAt(profile, 'apiKeyEnv') === undefined
      && stringAt(fallback, 'apiKeyEnv') === undefined && keyValue.length > 0
      ? schema.setPath(profile, ['apiKeyEnv'], keyRef)
      : profile
    /* v8 ignore next -- apply is only reachable from the rendered card, which required a resolved node */
    if (props.credentialOnly !== true && node !== undefined && settingsPath.length === 0) {
      const sectionError = schema.validate(node, next)
      if (sectionError !== undefined) return sectionError
    }
    const materializesNativeProfile = layout === 'pi-ai'
      && fallback === undefined
      && committedOriginal === undefined
      && Object.keys(next).length === 0
    const ops: SettingsPathOpView[] = props.credentialOnly === true
      ? []
      : materializesNativeProfile
        ? [{ op: 'set', path: [...settingsPath], value: {} }]
        : pathOps(settingsPath, committedOriginal, next)
    if (ops.length > 0) {
      // Setup editors stage disjoint provider paths in a single local draft.
      const written = await operations.writeSettings(ns, ops, props.compactSetup ? namespace.revision : expectedRevision)
      if (written.kind !== 'written') return written.kind === 'conflict' ? t('conflict') : written.message
      const applied = draftAt(schema, written.view, settingsPath)
      setCommittedOriginal(applied)
      setExpectedRevision(written.view.revision)
      // The mirror preserves the original property order. Use the same snapshot
      // for both sides of the dirty check after a model list is reset.
      setDraft(applied)
    } else if (ollama) {
      // Resetting an already-default catalog may generate no patch at all.
      setDraft(next)
      setCommittedOriginal(next)
    }
    if (keyValue.length > 0) {
      const stored = await operations.storeCredential(keyRef, keyValue)
      if (stored !== undefined) return stored
    }
    setKeyDraft('')
    return undefined
  }

  const apply = async (showFeedback = true): Promise<boolean> => {
    if (submitDisabled) return false
    if (validationFailure !== undefined) {
      if (showFeedback) {
        notify(validationFailure)
        editorRef.current?.querySelector<HTMLInputElement>('input[aria-invalid="true"]')?.focus()
      }
      return false
    }
    props.onSubmitCredential?.()
    setBusy(true)
    notify()
    try {
      const failure = await applyOnce()
      if (failure !== undefined) {
        if (showFeedback) notify(failure)
        return false
      }
      props.onClose(true)
      return true
    } finally {
      setBusy(false)
    }
  }

  const submitDisabled = disabled || listBusy || layout === 'unknown'
  const editorRef = useEditorDraft({
    dirty: !!ollama?.changed || keyDraft.length > 0 || JSON.stringify(draft) !== JSON.stringify(committedOriginal ?? {}),
    applyOnSave: !!ollama?.models.length, busy: busy || listBusy,
    canApply: !submitDisabled && validationFailure === undefined, validationMessage: validationFailure, fingerprint: JSON.stringify([draft, keyDraft, ollama?.url, ollama?.invalid]), apply: () => apply(false),
  })

  if (node === undefined) {
    // A directory entry addressing a position its schema cannot resolve is a
    // host-side inconsistency; showing it beats a blank card.
    return <p className={styles['error']}>{props.provider}: {props.t('settingsPathUnresolvable')}</p>
  }

  /**
   * The curated fields of one known adapter family. The family arrives
   * narrowed so the per-family branches below are total: an unknown namespace
   * renders the hint instead and never reaches this body.
   */
  const curatedFields = (family: 'deepseek' | 'pi-ai'): ReactNode => {
    // What a hand-declared route names for itself and nothing else can supply.
    // A whole-section `llm-deepseek` profile is a composition fact with no
    // per-route identity for its schema to carry, hence the family test.
    const ownsIdentity = family === 'pi-ai' && props.declared === true
    const defaultInput = schema.getPath(fallback, ['defaultInput'])
    const baseURL = stringAt(fallback, 'baseURL') ?? props.defaultBaseURL
    const endpointEnv = props.baseURLEnv ?? []
    const endpointHint = family === 'deepseek' ? t('deepSeekEndpointHint')
      : baseURL === undefined && endpointEnv.length > 0 ? t('baseUrlEnvironment').replace('{env}', () => endpointEnv.join(', ')) : undefined
    // A named reference is the only credential the adapter reads for this
    // route. Without one, a catalog route authenticates the way the directory
    // reports, and a declared route sends no key at all.
    const namedRef = stringAt(fallback, 'apiKeyEnv')
    const nativeAuth = namedRef === undefined ? props.nativeAuth : undefined
    // Display method-neutral references without changing the adapter's lookup.
    const authRefs = namedRef === undefined
      ? (nativeAuth?.env ?? []).filter(ref => !endpointEnv.includes(ref)) : [namedRef]
    const visibleRefs = authRefs.filter(ref => !ref.toLowerCase().includes('oauth'))
    const keyHint = visibleRefs[0]
    const checkedRefs = authRefs.map(ref => [
      ref, props.credentialChecks?.[ref] ?? (ref === namedRef ? props.credential : undefined),
    ] as const)
    const detected = checkedRefs.find(([, info]) => info?.configured === true)
    const detectedRef = detected?.[0]
    const detectedVisibleRef = detectedRef === undefined || !visibleRefs.includes(detectedRef) ? undefined : detectedRef
    const missingRefs = checkedRefs.length > 0 && checkedRefs.every(([, info]) => info?.configured === false)
    const savedCredential = detected?.[1]?.source === 'file'
    const credentialHint = props.compactSetup || keyDraft.length > 0 || savedCredential || keyHint === undefined || props.credentialRequired === true
      ? undefined
      : t(detectedRef === undefined ? missingRefs ? 'keyFallbackMissing' : 'keyFallbackUnchecked'
        : detectedVisibleRef === undefined ? 'keyFallbackDetectedHidden' : 'keyFallbackDetected')
        .replace('{hint}', () => detectedVisibleRef ?? keyHint)
    const keyHelp = visibleRefs.length === 0
      ? undefined
      : t('keyHelp').replace('{env}', () => visibleRefs.join(' / '))
    const authHelp = keyHelp === undefined ? null : (
      <Tooltip label={keyHelp} side="right" delayMs={0} focusDelayMs={0} portal openOnClick>
        <button type="button" className={styles['helpButton']} aria-label={t('authHelp')}>?</button>
      </Tooltip>
    )
    // A provider with no native key authentication has no key for this field to store.
    const keylessNativeAuth = nativeAuth?.env.length === 0 && nativeAuth.oauth
    const keyPlaceholder = keyHint === undefined || props.credentialRequired === true
      ? t('keyPlaceholder')
      : t(savedCredential ? 'keyPlaceholderSaved' : 'keyPlaceholderFallback').replace('{hint}', () => keyHint)
    /** What both family editors take: the rows, whose layer owns them, and the two writes. */
    const catalogProps = {
      models,
      overridden: modelsOverridden,
      t,
      disabled,
      onChange: (next: Record<string, unknown>[]) => {
        setDraft(current => schema.setPath(current, ['models'], next))
      },
      onReset: () => { setDraft(current => schema.deletePath(current, ['models'])) },
    }
    return (
      <>
        {keylessNativeAuth
          ? null
          : <div className={styles['field']}>
            <span className={styles['fieldLabel']}>
              {t('keyInput')}
              {props.compactSetup ? null : authHelp}
            </span>
            <ApiKeyInput
              t={t}
              value={keyDraft}
              placeholder={ollama?.keyHint ?? keyPlaceholder}
              aria-label={t('keyInput')}
              aria-invalid={credentialFailure !== undefined}
              aria-describedby={credentialHint === undefined ? undefined : `${props.provider}-credential-hint`}
              required={props.credentialRequired === true}
              autoFocus={props.autoFocusCredential === true}
              disabled={disabled}
              readOnly={!!ollama}
              onChange={(event) => { setKeyDraft(event.target.value) }}
            />
            {credentialHint === undefined ? null : <p id={`${props.provider}-credential-hint`} className={styles[missingRefs ? 'notice' : detectedRef === undefined ? 'advancedHint' : 'savedNotice']}>{credentialHint}</p>}
          </div>}
        {props.credentialOnly === true ? null : <>
          {/* The name and the protocol are the create card's two remaining
              profile fields; a route the adapter ships defaults both from
              its catalog entry and neither belongs on its card. */}
          {ownsIdentity
            ? (
              <div className={styles['field']}>
                <span className={styles['fieldLabel']}>{t('customDisplayName')}</span>
                <input
                  className={styles['input']}
                  type="text"
                  value={stringAt(draft, 'displayName') ?? ''}
                  // What this route is called the moment the field is
                  // cleared, which is the layer beneath the one this field
                  // edits: a `cordis.yml` may pin a name for a route the
                  // catalog does not ship, and only when nothing does is
                  // the answer the route id. Reading the effective value
                  // instead would echo the stored override back as the
                  // thing clearing restores.
                  placeholder={stringAt(schema.getPath(namespace.base, settingsPath), 'displayName')
                    ?? props.provider}
                  aria-label={t('customDisplayName')}
                  disabled={disabled}
                  onChange={(event) => { setField('displayName', event.target.value) }}
                />
              </div>
            )
            : null}
          <div className={styles['field']}>
            <span className={styles['fieldLabel']}>{t('baseUrl')}</span>
            <input
              className={styles['input']}
              type="text"
              aria-invalid={ollama ? !ollama.url : undefined}
              value={ollama?.address ?? stringAt(draft, 'baseURL') ?? (props.compactSetup && !editedBaseURL ? baseURL ?? '' : '')}
              placeholder={family === 'deepseek'
                ? t('deepSeekBaseUrl')
                : baseURL === undefined ? t(endpointEnv.length > 0 ? 'baseUrlConfigured' : 'baseUrlDefault')
                  : t('baseUrlPlaceholder').replace('{url}', () => baseURL)}
              title={endpointHint}
              aria-label={t('baseUrl')}
              disabled={disabled}
              onChange={(event) => {
                if (ollama) { ollama.setAddress(event.target.value); return }
                setEditedBaseURL(true)
                setField('baseURL', event.target.value === '' ? undefined : event.target.value)
              }}
            />
          </div>
          {/* The protocol sits beside the endpoint it describes, as it does
              on the create card. */}
          {ownsIdentity || (props.compactSetup && props.setupProtocolMixed)
            ? (
              <ProtocolSelect t={t} protocols={protocolOptions} value={providerApi ?? ''} disabled={disabled}
                unsetLabel={!ownsIdentity || providerApi === undefined ? t(ownsIdentity ? 'customApiUnset' : 'catalogProtocol') : undefined}
                onChange={next => { setField('api', next || undefined) }} />
            )
            : null}
          {/* Both families edit the same rows through the same contract; only
              the extras differ — DeepSeek's inherited capacities, pi-ai's
              endpoint interrogation. */}
          {props.compactSetup
            ? (
              <SetupModelCatalog
                {...catalogProps}
                focusModel={props.focusModel}
                models={settings || ollama ? shownModels : modelsOverridden ? models : []}
                inherited={ollama?.inherited ?? inherited}
                ollama={ollama}
                capacity={capacity}
                catalogStatus={ollama?.loading ? 'loading' : !catalogProvider || installed ? 'ready' : installed === null ? 'failed' : 'loading'}
                onChange={next => {
                  if (ollama) setDraft(current => ({ ...current, baseURL: ollama.url, models: next }))
                  else if (settings) setDraft(current => updateCatalog(current, next, installed ?? undefined))
                  else catalogProps.onChange(next)
                }}
                canClearToDefault={!schema.hasPath(committedOriginal, ['models'])}
                probe={probe}
                probeBlocked={credentialFailure}
                operations={operations}
                onBusyChange={setListBusy}
                onReset={ollama ? () => {
                  ollama.retry()
                  setDraft(current => schema.deletePath(current, ['models']))
                } : settings && !direct && !installed?.size ? undefined : () => {
                  setDraft(current => {
                    let next = schema.deletePath(current, ['models'])
                    if (!settings || !installed || !current.modelOverrides) return next
                    // Restore capacity defaults without removing unrelated per-model settings.
                    for (const [id, value] of Object.entries(current.modelOverrides)) {
                      const { contextWindow, maxTokens, ...rest } = value as Record<string, unknown>
                      if (contextWindow === undefined && maxTokens === undefined) continue
                      const path = ['modelOverrides', id]
                      if (Object.keys(rest).length) next = schema.setPath(next, path, rest)
                      else next = schema.deletePath(next, path)
                    }
                    return next
                  })
                }}
              />
            )
            : family === 'deepseek'
            ? (
              <DeepSeekModelsEditor
                {...catalogProps}
                defaultContextWindow={typeof defaultContextWindow === 'number'
                  ? defaultContextWindow
                  : undefined}
                defaultMaxTokens={typeof defaultMaxTokens === 'number' ? defaultMaxTokens : undefined}
              />
            )
            : (
              <ModelListEditor
                {...catalogProps}
                catalogProvider={props.declared === true ? undefined : props.provider}
                reasoningLevels={reasoningLevels}
                defaultInput={Array.isArray(defaultInput) ? defaultInput : undefined}
                probe={probe}
                probeBlocked={keyFailure}
                operations={operations}
                onBusyChange={setListBusy}
              />
            )}
        </>}
      </>
    )
  }

  return (
    <div ref={editorRef} className={props.credentialOnly === true ? styles['addBlock'] : styles['editor']}>
      {props.hideTitle === true
        ? null
        : (
          <div className={styles['editorHeader']}>
            <span className={styles['editorTitle']}>{props.displayName}</span>
            {!props.compactSetup && props.provider !== props.displayName
              ? <span className={styles['editorRoute']}>{props.provider}</span>
              : null}
          </div>
        )}
      {layout === 'unknown'
        ? <p className={styles['advancedHint']}>{`${t('advancedHint')} (${namespace.ns})`}</p>
        : curatedFields(layout)}
      {toast}
      {props.hideActions ? null : <EditorFooter
        t={t}
        busy={busy}
        submitDisabled={submitDisabled}
        submitLabelKey={props.submitLabelKey ?? 'apply'}
        submitBusyLabelKey={props.submitBusyLabelKey ?? 'applying'}
        {...props.cancelLabelKey === undefined ? {} : { cancelLabelKey: props.cancelLabelKey }}
        onCancel={() => { props.onClose(false) }}
        onSubmit={() => { void apply() }}
      />}
    </div>
  )
}
