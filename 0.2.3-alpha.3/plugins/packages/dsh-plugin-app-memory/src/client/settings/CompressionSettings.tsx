import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { defaults, maxPromptLength, routeKey, type Snapshot } from '../../settings.ts'
import { requestSettings } from '../api'
import { useFeedback } from './Feedback'
import { Budget, PolicyFields } from './PolicyFields'
import { calculate, draft, type Draft } from './draft'
import type { Translate } from '../locale'

function PromptField({
  t,
  value,
  original,
  edit,
}: {
  t: Translate
  value: string
  original: string
  edit(text: string): void
}) {
  const hint = useId()
  return (
    <label className="mem-prompt">
      <strong>{t('editor')}</strong>
      <textarea
        value={value}
        placeholder={original}
        rows={14}
        maxLength={maxPromptLength}
        aria-describedby={hint}
        aria-label={t('editor')}
        onChange={(e) => edit(e.target.value)}
        onKeyDown={(e) => {
          if (
            e.key !== 'Tab' ||
            value ||
            e.shiftKey ||
            e.altKey ||
            e.ctrlKey ||
            e.metaKey ||
            e.repeat ||
            e.nativeEvent.isComposing
          )
            return
          e.preventDefault()
          e.stopPropagation()
          const input = e.currentTarget
          edit(original)
          requestAnimationFrame(() => input.setSelectionRange(original.length, original.length))
        }}
      />
      <small id={hint}>
        <span>{t('scope')}</span>
        {value ? (
          <span>
            {value.length} / {maxPromptLength}
          </span>
        ) : (
          <span>
            <kbd>Tab</kbd> {t('fill')}
          </span>
        )}
      </small>
    </label>
  )
}

const denied = (status: unknown) => status === 401 || status === 403
export function CompressionSettings({ t }: { t: Translate }) {
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [key, setKey] = useState('')
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [prompt, setPrompt] = useState('')
  const [busy, setBusy] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [blocked, setBlocked] = useState('')
  const { notify: setNotice, toast } = useFeedback()
  const lifetime = useRef<AbortController>()
  useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    const { signal } = controller
    requestSettings(signal)
      .then((data) => {
        if (signal.aborted) return
        setSnapshot(data)
        setPrompt(data.settings.prompt)
      })
      .catch((status) => {
        if (!signal.aborted) setBlocked(t(denied(status) ? 'denied' : 'load'))
      })
    return () => controller.abort()
  }, [t])

  const models = snapshot?.models ?? []
  const selected = models.find((model) => routeKey(model) === key) ?? models[0]
  const current = selected && routeKey(selected)
  const baseline = snapshot?.settings.policies.find((policy) => routeKey(policy) === current)
  const data = selected && (drafts[current] ?? draft(baseline ?? defaults(selected)))
  const estimate = data && calculate(data, selected, models)

  function change(patch: Partial<Draft>) {
    setNotice('')
    setDrafts((prev) => ({ ...prev, [current]: { ...data, ...patch } }))
  }
  function reset() {
    setPrompt('')
    if (selected) change(draft(defaults(selected)))
    setNotice('')
  }
  // The shared instruction and the selected model are saved together.
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const signal = lifetime.current?.signal
    if (!snapshot || !signal || busy || conflict) return
    const settings = { ...snapshot.settings }
    settings.prompt = prompt
    if (selected) {
      if (!estimate || Object.keys(estimate.errors).length) {
        e.currentTarget.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
        setNotice(t('invalid'))
        return
      }
      settings.policies = settings.policies.filter((policy) => routeKey(policy) !== current)
      const { policy } = estimate
      if (JSON.stringify(draft(policy)) !== JSON.stringify(draft(defaults(selected))))
        settings.policies.push(policy)
    }
    setBusy(true)
    setNotice('')
    try {
      const result = await requestSettings(signal, { revision: snapshot.revision, settings })
      if (signal.aborted) return
      setSnapshot(result)
      setPrompt(result.settings.prompt)
      if (selected)
        setDrafts((prev) => {
          const next = { ...prev }
          delete next[current]
          return next
        })
      setNotice(t('saved'), true)
    } catch (status) {
      if (signal.aborted) return
      if (denied(status)) setBlocked(t('denied'))
      else if (status === 409) setConflict(true)
      else setNotice(t(status === 400 ? 'invalid' : 'failed'))
    } finally {
      if (!signal.aborted) setBusy(false)
    }
  }

  return (
    <div className="mem-settings">
      {blocked ? (
        <p className="mem-status" role="alert">
          {blocked}
        </p>
      ) : !snapshot ? (
        <div className="mem-loading" aria-busy="true">
          <i />
          <i />
          <i />
          <i />
          <i />
        </div>
      ) : (
        <form onSubmit={save} aria-busy={busy}>
          <div className="mem-fields">
            <fieldset disabled={busy}>
              {selected ? (
                <PolicyFields
                  t={t}
                  data={data}
                  estimate={estimate}
                  models={models}
                  source={selected}
                  change={change}
                  select={(value) => {
                    setNotice('')
                    setKey(value)
                  }}
                />
              ) : (
                <p className="mem-status">{t('unknown')}</p>
              )}
              <PromptField
                t={t}
                value={prompt}
                original={snapshot.defaultPrompt}
                edit={(v) => {
                  setNotice('')
                  setPrompt(v)
                }}
              />
            </fieldset>
          </div>
          {selected && <Budget t={t} estimate={estimate} source={selected} />}
          {conflict && (
            <p role="alert" className="mem-error">
              {t('conflict')}
            </p>
          )}
          <footer>
            <button className="mem-reset" type="button" onClick={reset} disabled={busy || conflict}>
              {t('reset')}
            </button>
            <button className="mem-save" type="submit" disabled={busy || conflict}>
              {t('save')}
            </button>
          </footer>
        </form>
      )}
      {toast}
    </div>
  )
}
