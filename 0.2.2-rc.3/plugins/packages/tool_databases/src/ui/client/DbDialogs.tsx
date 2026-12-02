/**
 * 数据库面板的两个弹层：模型提示词、连接编辑。
 *
 * 受控组件：草稿、busy、错误文案和保存动作都由 DbPanel 传入。
 * @module dsh-db/client/DbDialogs
 */

import { useId, useState } from 'react'
import { Button, IconCloseOutlineRegular, Input, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ConnectionConfig, PromptSettings } from './api.js'

export function PromptDialog({ draft, busy, error, onChange, onClose, onSave }: {
  draft: PromptSettings
  busy: string
  error: string | null
  onChange: (draft: PromptSettings) => void
  onClose: () => void
  onSave: () => void
}) {
  return <div className="dshDbFormMask dsp-overlay"><div className="dshDbForm dshDbPromptDialog dsp-modal" role="dialog" aria-modal="true" aria-labelledby="dshDbPromptTitle">
    <div className="dsp-modal-head">
      <h3 id="dshDbPromptTitle" className="dsp-modal-title">模型提示词</h3>
      <button type="button" className="dsp-modal-close" aria-label="关闭" disabled={!!busy} onClick={onClose}>×</button>
    </div>
    <div className="dsp-modal-body">
      <label className="dsp-field">
        <span>业务口径</span>
        <textarea
          className="dsp-textarea"
          rows={5}
          spellCheck={false}
          placeholder={`profession_one = 专业评价加扣分汇总
deductionscore = 扣分
hzpj_two = 汇总评价得分`}
          value={draft.glossary}
          disabled={!!busy}
          onChange={event => onChange({ ...draft, glossary: event.target.value })}
        />
      </label>
      <label className="dsp-field">
        <span>回答要求</span>
        <textarea
          className="dsp-textarea"
          rows={4}
          spellCheck={false}
          placeholder={`金额保留两位小数；扣分用「分」为单位
先给结论再给明细；结论不超过三行`}
          value={draft.rules}
          disabled={!!busy}
          onChange={event => onChange({ ...draft, rules: event.target.value })}
        />
      </label>
      {error !== null && <p className="dsp-hint" role="alert" style={{ color: 'var(--dsp-danger)' }}>{error}</p>}
    </div>
    <div className="dsp-modal-foot">
      <Button variant="ghost" disabled={!!busy} onClick={onClose}>取消</Button>
      <Button variant="primary" disabled={!!busy} onClick={onSave}>{busy === '保存提示词' ? '保存中…' : '保存'}</Button>
    </div>
  </div></div>
}

const connectionFields = [
  ['host', '主机', 'text'],
  ['port', '端口', 'number'],
  ['user', '用户名', 'text'],
  ['password', '密码', 'password'],
  ['database', '数据库名', 'text'],
] as const

export function ConnectionDialog({ editing, isNew, busy, targetChanged, onChange, onClose, onTest, onSave }: {
  editing: ConnectionConfig
  isNew: boolean
  busy: string
  targetChanged: boolean
  onChange: (next: ConnectionConfig) => void
  onClose: () => void
  onTest: () => void
  onSave: () => void
}) {
  const prefix = useId()
  const [attempted, setAttempted] = useState(false)
  const [passwordCleared, setPasswordCleared] = useState(false)
  const disabled = Boolean(busy)
  const title = isNew ? '新建连接' : '编辑连接'
  let passwordHint = ''
  if (!editing.password) {
    if (passwordCleared) passwordHint = '保存后清除密码'
    else if (editing.hasPassword && !targetChanged) passwordHint = '留空保留已保存的密码'
  }
  const errors = {
    host: editing.host?.trim() ? '' : '请输入主机',
    port: editing.port !== undefined && Number.isInteger(editing.port) && editing.port >= 1 && editing.port <= 65535
      ? '' : '请输入 1–65535 之间的整数',
    user: editing.user?.trim() ? '' : '请输入用户名',
    database: !editing.database?.trim() ? '请输入数据库名'
      : /[=]|^postgres(?:ql)?:\/\//i.test(editing.database.trim()) ? '请输入数据库名，连接字符串无法使用' : '',
    password: targetChanged && editing.hasPassword && editing.password === undefined ? '请重新输入密码' : '',
  }

  function submit(action: () => void) {
    if (disabled) return
    setAttempted(true)
    const invalidField = connectionFields.find(([key]) => errors[key])
    if (invalidField) {
      document.getElementById(`${prefix}-${invalidField[0]}`)?.focus()
      return
    }
    action()
  }

  function close() {
    if (!disabled) onClose()
  }

  return <Modal open headless title={title} onClose={close} backdropBlur={false} className="dshDbConnectionDialog">
    <form className="dshDbConnectionForm" autoComplete="off" noValidate aria-busy={disabled} onSubmit={event => {
      event.preventDefault()
      submit(onSave)
    }}>
      <div className="dshDbConnectionDialogHead">
        <h2>{title}</h2>
        <Button type="button" size="sm" variant="ghost" className="dshDbConnectionDialogClose" aria-label="关闭" disabled={disabled} onClick={close}>
          <IconCloseOutlineRegular size={16} aria-hidden="true" />
        </Button>
      </div>
      <div className="dshDbConnectionFields">
        {connectionFields.map(([key, label, type]) => {
          const id = `${prefix}-${key}`
          const error = attempted ? errors[key] : ''
          const hasSavedPassword = key === 'password' && editing.hasPassword
          const hint = key === 'password' ? passwordHint : ''
          const input = <Input id={id} type={type} value={editing[key] ?? ''} disabled={disabled}
            className={key === 'password' ? 'dshDbPasswordInput' : undefined}
            placeholder={hint || undefined}
            autoComplete={key === 'password' ? 'new-password' : 'off'}
            data-modal-autofocus={key === 'host' ? true : undefined}
            required={key !== 'password' || Boolean(targetChanged && hasSavedPassword)}
            min={key === 'port' ? 1 : undefined} max={key === 'port' ? 65535 : undefined}
            aria-invalid={Boolean(error) || undefined}
            aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
            onChange={event => {
              const { value, valueAsNumber } = event.currentTarget
              const nextValue = key === 'port'
                ? value === '' ? undefined : valueAsNumber
                : key === 'password' && value === '' && !passwordCleared ? undefined : value
              onChange({ ...editing, [key]: nextValue })
            }} />
          return <div key={key} className="dshDbConnectionField">
            <label className="dshDbConnectionFieldLabel" htmlFor={id}>{label}</label>
            {key === 'password' ? <div className="dshDbPasswordField">
              {input}
              {hasSavedPassword && <Button type="button" size="sm" variant="ghost" className="dshDbPasswordClear" aria-label="清除密码" disabled={disabled}
                onClick={() => {
                  document.getElementById(id)?.focus()
                  setPasswordCleared(true)
                  onChange({ ...editing, password: '', hasPassword: false })
                }}>清除</Button>}
            </div> : input}
            {hint && <span id={`${id}-hint`} hidden>{hint}</span>}
            {error && <p id={`${id}-error`} className="dshDbConnectionFieldFeedback" role="alert">{error}</p>}
          </div>
        })}
        <label className="dshDbConnectionCheck">
          <input type="checkbox" checked={editing.enabled !== false} disabled={disabled}
            onChange={event => onChange({ ...editing, enabled: event.target.checked })} />
          <span>允许模型使用此连接</span>
        </label>
      </div>
      <div className="dshDbConnectionDialogFoot">
        <Button type="button" variant="outline" disabled={disabled} aria-label={busy === '测试连接' ? '测试连接中' : '测试连接'}
          onClick={() => submit(onTest)}>{busy === '测试连接' ? '测试中…' : '测试'}</Button>
        <Button type="button" variant="outline" disabled={disabled} onClick={close}>取消</Button>
        <Button type="submit" variant="primary" disabled={disabled}>{busy === '保存连接' ? '保存中…' : '保存'}</Button>
      </div>
    </form>
  </Modal>
}

export function ConfirmDialog({ open, title, description, confirmLabel, busy, error, onCancel, onConfirm }: {
  open: boolean
  title: string
  description: string
  confirmLabel: string
  busy: string
  error: string | null
  onCancel: () => void
  onConfirm: () => void
}) {
  if (!open) return null
  return <div className="dshDbFormMask dsp-overlay"><div className="dshDbConfirm dsp-modal" role="alertdialog" aria-modal="true" aria-labelledby="dshDbConfirmTitle" aria-describedby="dshDbConfirmDesc">
    <div className="dsp-modal-head">
      <div>
        <h3 id="dshDbConfirmTitle" className="dsp-modal-title">{title}</h3>
        <p id="dshDbConfirmDesc" className="dsp-modal-desc">{description}</p>
      </div>
      <button type="button" className="dsp-modal-close" aria-label="关闭" disabled={!!busy} onClick={onCancel}>×</button>
    </div>
    {error !== null && <div className="dsp-modal-body"><p className="dsp-hint" role="alert" style={{ color: 'var(--dsp-danger)' }}>{error}</p></div>}
    <div className="dsp-modal-foot">
      <Button variant="ghost" disabled={!!busy} onClick={onCancel}>取消</Button>
      <button type="button" className="dshDbDangerBtn" disabled={!!busy} onClick={onConfirm}>{busy === '删除连接' ? '删除中…' : confirmLabel}</button>
    </div>
  </div></div>
}
