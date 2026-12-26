import { useMemo, useRef } from 'react'
import { defaults, identityFromText, maxPromptLength, textError, type Prompts, type Target } from '../../../contracts/system'
import { systemPrompts } from '../../api/system'
import { FormActions, LoadState } from '../../components/FormActions'
import { PromptEditor } from '../../components/PromptEditor'
import type { Translate } from '../../locales/messages'
import { useSettings } from '../../state/useSettings'

const keys = ['framework', 'assistant', 'additional'] as const
const examples = {
  framework: 'You are an AI agent powered by DeepSeek Harness.',
  assistant: 'You are a coding agent powered by the {{model}} model.',
  additional: '简单问候时简短回应，不主动介绍工具或业务系统。用户需要建议时，先给出结论，再说明理由。',
}

export function SystemPromptForm({ target, t }: { target: Target; t: Translate }) {
  const request = useMemo(() => async (signal: AbortSignal, patch?: Partial<Prompts>) =>
    ({ value: await systemPrompts(target, signal, patch) }), [target])
  const { form, busy, error, retry, change, changed, save } = useSettings<Prompts, { value: Prompts }>(request, t)
  const wrapper = useRef<HTMLDivElement | null>(null)
  if (!form) return <LoadState error={error} retry={retry} t={t} />
  const empty = !form.framework.text && !form.assistant.text && !form.additional
  function submit() {
    const invalid = wrapper.current?.querySelector<HTMLTextAreaElement>('.prompt-field > textarea[aria-invalid="true"]')
    if (invalid) return invalid.focus()
    void save()
  }
  return <>
    <div className="prompt-system-fields" ref={wrapper}>
      {keys.map(key => {
        const text = key === 'additional' ? form.additional : form[key].text
        return <div key={key} className="prompt-system-item">
          <PromptEditor t={t} label={t('settings.' + key)} disabled={busy} value={text}
            max={maxPromptLength} error={textError(text)} example={examples[key]}
            hint={t(text.trim() ? 'settings.variables' : 'settings.' + key + 'Hint')}
            change={next => change({ [key]: key === 'additional' ? next : identityFromText(next) })} />
        </div>
      })}
    </div>
    <FormActions t={t} busy={busy} changed={changed} save={submit} reset={empty ? undefined : () => change(defaults)} />
  </>
}
