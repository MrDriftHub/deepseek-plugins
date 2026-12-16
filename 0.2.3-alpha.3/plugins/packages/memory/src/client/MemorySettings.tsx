import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { defaults, maxPromptLength, routeKey, type Settings, type Snapshot } from '../settings.ts'
import { Budget, PolicyFields } from './PolicyFields'
import { calculate, draft, type Draft } from './draft'
import type { Translate } from './locale'
import css from './style.css?inline'

export function MemoryIcon() {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
    <path d="M20 21H6a3 3 0 0 1 0-6h14V3H6a3 3 0 0 0-3 3v12m16-3v6M10 3v8l3-2 3 2V3"/>
  </svg>
}

async function request(signal: AbortSignal, body?: { revision: string; settings: Settings }): Promise<Snapshot> {
  const res = await fetch('/plugins/memory/v1/settings', {
    signal, credentials: 'same-origin', cache: 'no-store', redirect: 'error',
    ...(body && {method: 'PUT', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body)}),
  })
  if (!res.ok) throw res.status
  return res.json()
}

function PromptField({ t, value, original, edit }: {t: Translate; value: string; original: string; edit(text:string):void}) {
  const hint = useId()
  return <label className="mem-prompt">
    <strong>{t('editor')}</strong>
    <textarea value={value} placeholder={original} rows={14} maxLength={maxPromptLength} aria-describedby={hint}
      aria-label={t('editor')} onChange={e => edit(e.target.value)}
      onKeyDown={e => {
        if (e.key !== 'Tab' || value || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey ||
            e.repeat || e.nativeEvent.isComposing) return
        e.preventDefault()
        e.stopPropagation()
        const input = e.currentTarget
        edit(original)
        requestAnimationFrame(() => input.setSelectionRange(original.length, original.length))
      }}/>
    <small id={hint}><span>{t('scope')}</span>
      {value ? <span>{value.length} / {maxPromptLength}</span> : <span><kbd>Tab</kbd> {t('fill')}</span>}
    </small>
  </label>
}

const denied = (status: unknown) => status === 401 || status === 403
export function MemorySettings({ t, tab }: { t: Translate; tab:"compression"|"prompt" }) {
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [key, setKey] = useState('')
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [prompt, setPrompt] = useState('')
  const [busy, setBusy] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [blocked, setBlocked] = useState('')
  const [notice, setNotice] = useState('')
  const lifetime = useRef<AbortController>()
  const pane = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    const { signal } = controller
    request(signal).then(data => {
      if (signal.aborted) return
      setSnapshot(data)
      setPrompt(data.settings.prompt)
    }).catch(status => {
      if (!signal.aborted) setBlocked(t(denied(status) ? 'denied' : 'load'))
    })
    return () => controller.abort()
  }, [t])
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 2600)
    return () => window.clearTimeout(timer)
  }, [notice])

  const models = snapshot?.models ?? []
  const selected = models.find(model => routeKey(model) === key) ?? models[0]
  const current = selected && routeKey(selected)
  const baseline = snapshot?.settings.policies.find(policy => routeKey(policy) === current)
  const data = selected && (drafts[current] ?? draft(baseline ?? defaults(selected)))
  const estimate = data && calculate(data, selected, models)
  const isPrompt = tab === 'prompt'

  function change(patch: Partial<Draft>) {
    setNotice('')
    setDrafts(prev => ({...prev, [current]: {...data, ...patch}}))
  }
  function reset() {
    if (isPrompt) setPrompt('')
    else if (selected) change(draft(defaults(selected)))
    setNotice('')
  }
  // Each save changes just the active tab and model. Unsubmitted edits stay local.
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const signal = lifetime.current?.signal
    if (!snapshot || !signal || busy || conflict) return
    const settings = {...snapshot.settings}
    if (isPrompt) settings.prompt = prompt
    else {
      if (!estimate || Object.keys(estimate.errors).length) {
        e.currentTarget.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
        setNotice(t('invalid'))
        return
      }
      settings.policies = settings.policies.filter(policy => routeKey(policy) !== current)
      const {policy} = estimate
      if (JSON.stringify(draft(policy)) !== JSON.stringify(draft(defaults(selected)))) settings.policies.push(policy)
    }
    setBusy(true)
    setNotice('')
    try {
      const result = await request(signal, {revision:snapshot.revision, settings})
      if (signal.aborted) return
      setSnapshot(result)
      if (isPrompt) setPrompt(result.settings.prompt)
      else setDrafts(prev => {
        const next = {...prev}
        delete next[current]
        return next
      })
      setNotice(t('saved'))
    } catch (status) {
      if (signal.aborted) return
      if (denied(status)) setBlocked(t('denied'))
      else if (status === 409) setConflict(true)
      else setNotice(t(status === 400 ? 'invalid' : 'failed'))
    } finally {
      if (!signal.aborted) setBusy(false)
    }
  }

  return <section className="mem-settings" aria-label={t('nav')}>
    <style>{css}</style>
    {blocked ? <p className="mem-status" role="alert">{blocked}</p> :
      !snapshot ? <div className="mem-loading" aria-busy="true"><i/><i/><i/><i/><i/></div> :
      <form onSubmit={save} aria-busy={busy}>
        <div className="mem-fields" ref={pane}>
          <fieldset disabled={busy}>
            {isPrompt ? <PromptField t={t} value={prompt} original={snapshot.defaultPrompt}
              edit={v => {setNotice(''); setPrompt(v)}}/> :
              selected ? <PolicyFields t={t} data={data} estimate={estimate} models={models} source={selected}
                change={change} select={value => {setNotice(''); setKey(value)}}/> :
              <p className="mem-status">{t('unknown')}</p>}
          </fieldset>
        </div>
        {!isPrompt && selected && <Budget t={t} estimate={estimate} source={selected}/>}
        {conflict && <p role="alert" className="mem-error">{t('conflict')}</p>}
        {(isPrompt || selected) && <footer>
          <button className="mem-reset" type="button" onClick={reset} disabled={busy || conflict || (isPrompt && !prompt)}>{t('reset')}</button>
          <button className="mem-save" type="submit" disabled={busy || conflict}>{t('save')}</button>
        </footer>}
      </form>}
    {notice && <span role="status" className="mem-toast">{notice}</span>}
  </section>
}
