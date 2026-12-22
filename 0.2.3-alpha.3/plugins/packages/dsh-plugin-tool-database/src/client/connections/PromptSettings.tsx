import { useEffect, useId, useRef, useState } from 'react'
import {
  Button, IconChevronRightOutlineRegular, IconCloseOutlineRegular, IconRefreshOutlineRegular, Modal, Switch,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { ConnectionPrompt } from '../../contracts/connection.js'
import { DESCRIPTION_LIMIT, PROMPT_TEXT_LIMIT, type PromptSettings } from '../../shared/prompt.js'
import { api, type ConnectionConfig } from '../api.js'
import { connectionEndpoint } from './connection.js'

function PromptField({ label, value, placeholder, example, limit = PROMPT_TEXT_LIMIT, className, disabled, readOnly, onChange }: {
  label: string
  value: string
  placeholder?: string
  example?: string
  limit?: number
  className?: string
  disabled: boolean
  readOnly: boolean
  onChange: (text: string) => void
}) {
  const id = useId()
  const suggestion = !readOnly && !value ? example : undefined
  return <div className={`dshDbPromptField ${className ?? ''}`}>
    <label htmlFor={id}>{label}</label>
    <textarea id={id} className="dsp-textarea" aria-describedby={id + '-count'} value={value}
      spellCheck={false} maxLength={limit} placeholder={readOnly ? '' : example ?? placeholder}
      disabled={disabled} readOnly={readOnly}
      onChange={event => onChange(event.currentTarget.value)}
      onKeyDown={event => {
        if (!suggestion || event.key !== 'Tab' || event.shiftKey || event.metaKey || event.ctrlKey ||
          event.altKey || event.repeat || event.nativeEvent.isComposing) return
        event.preventDefault()
        event.stopPropagation()
        onChange(suggestion)
      }} />
    <small id={id + '-count'}>{suggestion ? <><kbd>Tab</kbd> 填入示例</> : `${value.length} / ${limit}`}</small>
  </div>
}

export function PromptDialog({ busy, canEdit, onClose, onSave }: {
  busy: string
  canEdit: boolean
  onClose: () => void
  onSave: (draft: PromptSettings) => void
}) {
  const [draft, setDraft] = useState<PromptSettings>()
  const [defaults, setDefaults] = useState<PromptSettings>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    void api.getPrompt(controller.signal).then(result => {
      if (controller.signal.aborted) return
      setDefaults(result.defaults)
      setDraft(result.prompt)
    }).catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [])

  const disabled = !!busy
  const fieldProps = { disabled, readOnly: !canEdit }
  return <Modal open headless title="提示词" backdropBlur={false} className="dshDbPromptDialog"
    onClose={() => { if (!disabled) onClose() }}>
    <form className="dshDbPromptForm" onSubmit={event => {
      event.preventDefault()
      if (draft && canEdit && !disabled) onSave(draft)
    }}>
      <div className="dsp-modal-head">
        <div>
          <h2 className="dsp-modal-title">提示词</h2>
          <p className="dsp-modal-desc">对所有启用的数据库连接生效。留空不注入。</p>
        </div>
        <button type="button" className="dsp-modal-close" aria-label="关闭" onClick={onClose} disabled={disabled}>
          <IconCloseOutlineRegular size={16} aria-hidden="true" />
        </button>
      </div>
      <div className="dsp-modal-body" aria-busy={!draft && !failed}>
        {draft ? <>
          <PromptField {...fieldProps} label="数据库使用指引" className="dshDbGlobalGuide" value={draft.guide}
            onChange={guide => setDraft({ ...draft, guide })} />
          <PromptField {...fieldProps} label="业务口径" value={draft.glossary} placeholder="例如，按自然季度汇总，采用北京时间。"
            onChange={glossary => setDraft({ ...draft, glossary })} />
          <PromptField {...fieldProps} label="回答要求" value={draft.rules} placeholder="例如，先给结论，再列明细。标明统计时段、数据来源和计量单位。"
            onChange={rules => setDraft({ ...draft, rules })} />
        </> : failed ? <p role="alert" className="dshDbEmpty">提示词加载失败</p> :
          <div className="dshDbPromptSkeleton" aria-hidden="true"><div /><div /><div /></div>}
      </div>
      <div className="dsp-modal-foot">
        {canEdit && draft && defaults && <Button type="button" variant="ghost" className="dshDbRestore"
          icon={<IconRefreshOutlineRegular size={15} aria-hidden="true" />} disabled={disabled}
          onClick={() => setDraft(defaults)}>恢复默认</Button>}
        <Button type="button" variant="ghost" onClick={onClose} disabled={disabled}>{canEdit && draft ? '取消' : '关闭'}</Button>
        {canEdit && draft && <Button type="submit" variant="primary" disabled={disabled}>{disabled ? '保存中…' : '保存'}</Button>}
      </div>
    </form>
  </Modal>
}

export function ConnectionSettings({ connection, busy, canEdit, showInfo, onShowInfo, onTest, onEdit, onDelete, onToggle, onSave }: {
  connection: ConnectionConfig
  busy: string
  canEdit: boolean
  showInfo: boolean
  onShowInfo: (show: boolean) => void
  onTest: () => void
  onEdit: () => void
  onDelete: () => void
  onToggle: (enabled: boolean) => void
  onSave: (draft: ConnectionPrompt) => Promise<boolean>
}) {
  const [draft, setDraft] = useState<ConnectionPrompt | null>(null)
  const nav = useRef<HTMLButtonElement>(null)
  const previous = useRef(showInfo)
  useEffect(() => {
    if (showInfo !== previous.current) nav.current?.focus()
    previous.current = showInfo
  }, [showInfo])
  const saved = { businessDescription: connection.businessDescription ?? '', usageGuide: connection.usageGuide ?? '' }
  const current = draft ?? saved
  const dirty = current.businessDescription !== saved.businessDescription || current.usageGuide !== saved.usageGuide
  const disabled = !!busy || !canEdit
  const fieldProps = { disabled: !!busy, readOnly: !canEdit }

  if (showInfo) return <section className="dshDbConnectionSettings" aria-label="连接信息">
    <button type="button" ref={nav} className="dshDbInfoBack" onClick={() => onShowInfo(false)}>← 返回设置</button>
    <div className="dshDbSettingsHeading">
      <h2>连接信息</h2>
      {canEdit && <div className="dshDbConnectionSettingActions">
        <Button variant="outline" disabled={disabled} onClick={onTest}>{busy === '测试连接' ? '测试中…' : '测试'}</Button>
        <Button variant="outline" disabled={disabled} onClick={onEdit}>编辑</Button>
      </div>}
    </div>
    <dl>
      <div><dt>主机</dt><dd>{connection.host ?? 'localhost'}</dd></div>
      <div><dt>端口</dt><dd>{connection.port ?? 5432}</dd></div>
      <div><dt>用户名</dt><dd>{connection.user}</dd></div>
      <div><dt>数据库名</dt><dd>{connection.database}</dd></div>
    </dl>
    {canEdit && <div className="dshDbSettingsRow dshDbSettingsRemoval">
      <span>删除连接</span>
      <Button variant="outline" className="dshDbSettingsDelete" disabled={disabled} onClick={onDelete}>删除</Button>
    </div>}
  </section>

  return <section className="dshDbConnectionSettings" aria-label="设置">
    <button ref={nav} type="button" className="dshDbSettingsRow dshDbInfoLink" onClick={() => onShowInfo(true)}>
      <span>连接信息</span>
      <span>{connectionEndpoint(connection)}<IconChevronRightOutlineRegular size={14} aria-hidden="true" /></span>
    </button>
    <div className="dshDbSettingsRow dshDbSettingsAccess">
      <span>允许模型使用此连接</span>
      <Switch label="允许模型使用此连接" checked={connection.enabled !== false} disabled={disabled} onChange={onToggle} />
    </div>
    {canEdit && <form className="dshDbLocalPrompts" onSubmit={async event => {
      event.preventDefault()
      if (!disabled && await onSave(current)) setDraft(null)
    }}>
      <PromptField {...fieldProps} label="业务描述" limit={DESCRIPTION_LIMIT} value={current.businessDescription}
        example="收录电网运行异常事件和整改记录，可查询事件数量、原因及整改进度。"
        onChange={businessDescription => setDraft({ ...current, businessDescription })} />
      <PromptField {...fieldProps} label="使用指引" className="dshDbLocalGuide" value={current.usageGuide}
        example="统计事件数量时，按事件 ID 去重。分析单起事件时，核对事件经过、暴露问题及整改建议。"
        onChange={usageGuide => setDraft({ ...current, usageGuide })} />
      <div className="dshDbLocalActions">
        {dirty && <Button type="button" variant="outline" disabled={disabled} onClick={() => setDraft(null)}>取消</Button>}
        <Button type="submit" variant="primary" disabled={disabled}>{busy === '保存使用指引' ? '保存中…' : '保存'}</Button>
      </div>
    </form>}
  </section>
}
