import { useState } from 'react'
import { loadOptimization } from '../../api/optimization'
import { FormActions, LoadState } from '../../components/FormActions'
import { SettingsNav } from '../../components/SettingsNav'
import type { Translate } from '../../locales/messages'
import type { ModelOptionsFace } from '../../state/models'
import { useSettings } from '../../state/useSettings'
import type { Optimization } from '../../../contracts/optimization'
import { InputAndSuggestions } from './InputAndSuggestions'
import { ModelParameters } from './ModelParameters'
import { RewritePrompt } from './RewritePrompt'
import { SuggestionPrompt } from './SuggestionPrompt'
import { inputKeys, modelKeys, numberError, type Options } from './NumericField'

const pages = ['input', 'parameters', 'systemPrompt', 'suggestPrompt'] as const
type Page = typeof pages[number]
type Result = Awaited<ReturnType<typeof loadOptimization>>

export function OptimizationPage({ t, models }: { t: Translate; models: ModelOptionsFace }) {
  const [page, select] = useState<Page>('input')
  const [empty, setEmpty] = useState<Options['empty']>({})
  const { saved, form, change, changed, busy, cancel, retry, error, save } = useSettings<Optimization, Result>(loadOptimization, t)
  const nav = <SettingsNav label={t('optimization')} items={pages} value={page} name={key => t('settings.' + key)} select={select} />
  if (!saved || !form) return <>{nav}<LoadState t={t} error={error} retry={retry} /></>
  const options: Options = {
    t, value: form, empty,
    change(patch) {
      const next = { ...patch }
      const hidden = patch.hoverSuggest === false ? ['hoverDelayMs'] as const :
        patch.includeHistory === false ? ['historyMessageChars', 'historyMessages'] as const : []
      for (const key of hidden) {
        if (numberError(options, key)) next[key] = saved.value[key]
        setEmpty(previous => ({ ...previous, [key]: false }))
      }
      change(next)
    },
    number(key, raw) {
      setEmpty(previous => ({ ...previous, [key]: raw === '' }))
      if (raw !== '') change({ [key]: Number(raw) })
    },
  }
  function submit() {
    const key = [...inputKeys, ...modelKeys].find(name => numberError(options, name))
    if (!key) return void save()
    select(modelKeys.some(name => name === key) ? 'parameters' : 'input')
    requestAnimationFrame(() => document.getElementById('prompt-' + key)?.focus())
  }
  const long = page === 'systemPrompt' || page === 'suggestPrompt'
  const hasChanges = changed || Object.values(empty).some(Boolean)
  return <>
    {nav}
    <div className={long ? 'prompt-content prompt-long' : 'prompt-content'} role="tabpanel"
      aria-labelledby={'prompt-tab-' + page} id={'prompt-panel-' + page}>
      <fieldset className="prompt-options" disabled={busy} key={page}>
        {page === 'input' && <InputAndSuggestions {...options} />}
        {page === 'parameters' && <ModelParameters models={models} options={options} />}
        {page === 'systemPrompt' && <RewritePrompt options={options} example={saved.defaultSystemPrompt} busy={busy} />}
        {page === 'suggestPrompt' && <SuggestionPrompt options={options} busy={busy}
          example={saved.defaultSuggestPrompt.replace('{maxChars}', String(form.maxSuggestChars))} />}
      </fieldset>
      <FormActions t={t} busy={busy} changed={hasChanges} save={submit} cancel={() => { setEmpty({}); cancel() }} />
    </div>
  </>
}
