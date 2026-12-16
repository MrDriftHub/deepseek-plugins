import * as React from 'react'
import { defaults, identityFromText, maxPromptLength, normalize, textError } from '../prompts'
import type { PromptSettings, Prompts } from '../prompts'
import { style } from './promptStyle'

const endpoint = '/plugins/ui-chat/v1/prompts'
const keys = ['framework', 'assistant', 'additional'] as const
const labels = { framework: '框架身份', assistant: '助手身份', additional: '补充提示词' }
const examples = {
  framework: 'You are an AI agent powered by DeepSeek Harness.',
  assistant: 'You are a coding agent powered by the {{model}} model.',
  additional: '简单问候时简短回应，不主动介绍工具或业务系统。用户需要建议时，先给出结论，再说明理由。',
}

export function ChatIcon() {
  return <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M8 18.5 3 22V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4v7.5a4 4 0 0 1-4 4Z" />
    <path d="M8 8.5h8M8 13h5" />
  </svg>
}

async function request(signal: AbortSignal, value?: PromptSettings): Promise<PromptSettings> {
  const response = await fetch(endpoint, {
    signal, credentials: 'same-origin', cache: 'no-store', redirect: 'error',
    ...(value && { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) }),
  })
  if (!response.ok) throw response.status
  const { revision, prompts } = await response.json()
  return { revision, prompts: normalize(prompts) }
}

export function ChatSettings() {
  const [saved, setSaved] = React.useState<PromptSettings>()
  const [draft, setDraft] = React.useState<Prompts>(defaults)
  const [busy, setBusy] = React.useState(false)
  const [blocked, setBlocked] = React.useState('')
  const [notice, setNotice] = React.useState('')
  const [conflict, setConflict] = React.useState(false)
  const lifetime = React.useRef<AbortController>()
  const prefix = React.useId()
  const permission = '仅平台管理员可配置普通对话提示词'
  const denied = (status: unknown) => status === 401 || status === 403
  const accept = (settings: PromptSettings) => {
    setDraft(settings.prompts)
    setSaved(settings)
  }

  React.useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    void request(controller.signal).then(accept, status => {
      if (!controller.signal.aborted) setBlocked(denied(status) ? permission : '提示词设置加载失败')
    })
    return () => controller.abort()
  }, [])
  React.useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 3000)
    return () => window.clearTimeout(timer)
  }, [notice])

  function edit(key: keyof Prompts, text: string) {
    setNotice('')
    setDraft(current => ({ ...current, [key]: key === 'additional' ? text : identityFromText(text) }))
  }

  function resetDraft() {
    setNotice('')
    setDraft(defaults)
  }

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const invalid = e.currentTarget.querySelector<HTMLTextAreaElement>('[aria-invalid="true"]')
    if (invalid) return invalid.focus()
    const signal = lifetime.current?.signal
    if (!signal || !saved || busy || conflict) return
    setBusy(true)
    setNotice('')
    try {
      const updated = await request(signal, { revision: saved.revision, prompts: normalize(draft) })
      if (!signal.aborted) {
        accept(updated)
        setNotice('保存成功')
      }
    } catch (status) {
      if (signal.aborted) return
      if (denied(status)) setBlocked(permission)
      else if (status === 409) setConflict(true)
      else setNotice('保存失败')
    } finally {
      if (!signal.aborted) setBusy(false)
    }
  }

  function editor(key: keyof Prompts) {
    const value = key === 'additional' ? draft.additional : draft[key].text
    const error = textError(value)
    const id = prefix + key
    const hint = value.trim() ? '可用 {{model}} 和 {{provider}} 引用模型和提供商。'
      : key === 'additional' ? '留空不注入补充提示词。' : `留空使用默认${labels[key]}。`
    return <div className="chat-field" key={key}>
      <label htmlFor={id}>{labels[key]}</label>
      <textarea id={id} rows={4} value={value} placeholder={examples[key]} disabled={busy}
        aria-invalid={!!error} aria-describedby={id + '-hint'}
        onChange={e => edit(key, e.currentTarget.value)}
        onKeyDown={e => {
          if (value || e.key !== 'Tab' || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey ||
              e.repeat || e.nativeEvent.isComposing) return
          e.preventDefault()
          e.stopPropagation()
          edit(key, examples[key])
        }} />
      <div className="chat-hint" id={id + '-hint'}>
        {error ? <span className="chat-error" role="alert">{error}</span> : <span>{hint}</span>}
        {value ? <span>{value.length} / {maxPromptLength}</span> : <span><kbd>Tab</kbd> 填入示例</span>}
      </div>
    </div>
  }

  return <section className="ui-chat-settings" aria-label="Chat">
    <style>{style}</style>
    <h2>Chat 设置</h2>
    <h3><span>提示词</span></h3>
    {blocked ? <p role="alert" className="chat-blocked">{blocked}</p> :
      !saved ? <div className="chat-skeleton" aria-label="加载提示词设置" aria-busy="true">
        {keys.map(key => <div key={key} />)}
      </div> :
      <form onSubmit={save} aria-busy={busy} aria-label="提示词">
        <div className="chat-fields">{keys.map(editor)}</div>
        <footer>
          {conflict && <p className="chat-error" role="alert">配置已被其他管理员更新，请保留修改后重新打开 Chat 设置。</p>}
          <button type="button" className="chat-reset" onClick={resetDraft}
            disabled={busy || conflict || !(draft.framework.text || draft.assistant.text || draft.additional)}>重置</button>
          <button type="submit" disabled={busy || conflict}>{busy ? '保存中' : '保存'}</button>
        </footer>
        {notice && <div className="chat-notice" role="status">{notice}</div>}
      </form>}
  </section>
}
