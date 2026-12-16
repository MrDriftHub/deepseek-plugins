import { useEffect, useState } from 'react'
import { defaults, policy, prompts, type Snapshot, type Policy } from '../longterm/types.ts'
import { routeKey, type ModelInfo } from '../settings.ts'
import { MemorySettings } from './MemorySettings'
import type { Translate } from './locale'
import { Empty, Group, Pick, Row, Tabs, Toggle } from './Controls'

const sections = ['长期记忆', '上下文压缩', '记忆提取', '记忆召回', '记忆整理', '提示词', '数据库连接']
const promptLabels = ['压缩摘要', '记忆提取', '冲突与合并', '记忆整理']
const fields = ['extraction', 'conflict', 'organize'] as const
export type Run = (input: unknown, notice?: string) => Promise<boolean>
export function Preferences({
  data,
  t,
  run,
  initial,
}: {
  data: Snapshot
  t: Translate
  run: Run
  initial: string
}) {
  const [tab, setTab] = useState(initial)
  function chooseTab(value: string) {
    setTab(value)
    configure(data.policy ?? policy)
    personal(data.preferences)
    choose(promptLabels[0])
  }
  const [prompt, choose] = useState(promptLabels[0])
  const [pref, personal] = useState(data.preferences)
  const [config, configure] = useState(data.policy ?? policy)
  const [models, setModels] = useState<ModelInfo[]>([])
  useEffect(() => {
    personal(data.preferences)
    configure(data.policy ?? policy)
  }, [data])
  useEffect(() => {
    if (!data.admin || tab !== '记忆提取') return
    const c = new AbortController()
    fetch('/plugins/memory/v1/settings', { signal: c.signal, cache: 'no-store', redirect: 'error' })
      .then((r) => (r.ok ? r.json() : undefined))
      .then((r) => setModels(r?.models ?? []))
      .catch(() => {})
    return () => c.abort()
  }, [data.admin, tab])
  const update = (k: keyof Policy, v: unknown) => configure((old) => ({ ...old, [k]: v }))
  const toggle = (key: keyof Policy, label: string) => (
    <Toggle label={label} on={!!config[key]} change={(v) => update(key, v)} />
  )
  const mine = (key: keyof typeof pref, label: string) => (
    <Toggle label={label} on={pref[key]} change={(v) => personal({ ...pref, [key]: v })} />
  )
  const select = (key: keyof Policy, label: string, values: (string | readonly [string, string])[]) => (
    <Row label={label}>
      <Pick label={label} values={values} value={String(config[key])} change={(v) => update(key, v)} />
    </Row>
  )
  const number = (k: keyof Policy, label: string, unit: string, min: number, max: number) => (
    <Row label={label}>
      <label className="measure">
        <input
          aria-label={label}
          required
          type="number"
          min={min}
          max={max}
          value={String(config[k])}
          onChange={(e) => update(k, e.target.value === '' ? '' : Number(e.target.value))}
        />
        <small>{unit}</small>
      </label>
    </Row>
  )
  const key = fields[promptLabels.indexOf(prompt) - 1]
  function panel() {
    if (tab === '数据库连接')
      return (
        <>
          <Group title={tab} caption={data.connected ? '已连接' : '未连接'}>
            <Row label="存储介质">PostgreSQL</Row>
            <label className="block">
              数据库地址
              <input value={data.address || '未配置'} readOnly />
            </label>
            <Row label="Schema">{data.schema || '—'}</Row>
            <Row label="密码">
              <small>{data.configured ? '由当前服务托管' : '未配置'}</small>
            </Row>
            <Row label="TLS">{data.tls || '—'}</Row>
          </Group>
          <Group title="存储范围">
            <Row label="长期记忆与使用记录">
              <small>
                {data.schema || '—'}.memory_* · {data.namespace || '—'}
              </small>
            </Row>
            <Row label="工作记忆与压缩检查点">
              <small>宿主会话存储</small>
            </Row>
            <Row label="压缩配置与摘要提示词">
              <small>沿用插件配置文件</small>
            </Row>
          </Group>
          <div className="acts">
            <button className="action" onClick={() => void run({ op: 'test' }, '连接正常')}>
              测试连接
            </button>
          </div>
        </>
      )
    if (tab === '上下文压缩')
      return (
        <Group title={tab} caption="全站 · 按模型保存">
          <MemorySettings t={t} tab="compression" />
        </Group>
      )
    if (tab === '提示词')
      return (
        <Group title="提示词" caption="全站共用">
          <div className="block">
            <Pick
              label="提示词类型"
              value={prompt}
              values={data.connected ? promptLabels : promptLabels.slice(0, 1)}
              change={(value) => {
                choose(value)
                configure(data.policy ?? policy)
              }}
            />
          </div>
          {!key || !data.connected ? (
            <MemorySettings t={t} tab="prompt" />
          ) : (
            <>
              <label className="block">
                {prompt}提示词
                <textarea
                  rows={12}
                  value={config[key]}
                  placeholder={prompts[key]}
                  maxLength={16000}
                  onChange={(e) => update(key, e.target.value)}
                  onKeyDown={(e) => {
                    if (!config[key] && e.key === 'Tab' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      update(key, prompts[key])
                    }
                  }}
                />
              </label>
              <small>留空使用默认提示词。按 Tab 填入原文。</small>
              {key === 'organize' && (
                <p className="muted">
                  启用个人自动提取并指定提取模型后，整理时使用此提示词复核重复项。其余情况在本地匹配。
                </p>
              )}
              {actions()}
            </>
          )}
        </Group>
      )
    if (!data.connected) return <Empty>长期记忆库未连接，会话压缩仍可使用。</Empty>
    if (tab === '长期记忆')
      return (
        <>
          <Group title={tab} caption="仅本人">
            {mine('use', '在对话中使用记忆')}
            {mine('collect', '允许自动提取候选记忆')}
            {mine('feedback', '显示记忆更新提示')}
          </Group>
          <Group title="适用对话">
            {mine('ordinary', '普通对话')}
            {mine('workspace', '工作区对话')}
          </Group>
          <p className="muted">临时对话不会读取或生成长期记忆。自动提取会将用户消息和相关记忆发送给提取模型。</p>
        </>
      )
    if (tab === '记忆提取')
      return (
        <>
          <Group title={tab} caption="全站">
            {toggle('extract', '允许生成记忆建议')}
            {select('run', '提取时机', ['每轮结束后', '压缩前', '会话空闲后'])}
            {select('model', '提取模型', [
              ['', '跟随当前模型'],
              ...models.map((m) => [routeKey(m), m.providerName + ' / ' + m.model] as const),
            ])}
          </Group>
          <Group title="写入规则">
            <Row label="模型提取的内容">
              <small>本人确认后生效</small>
            </Row>
            <Row label="密钥、口令与令牌">
              <small>始终排除</small>
            </Row>
            {toggle('redact', '隐藏联系方式')}
            <Row label="发生冲突时">
              <small>保留原文，送交本人核对</small>
            </Row>
          </Group>
        </>
      )
    if (tab === '记忆召回')
      return (
        <>
          <Group title="召回方式" caption="全站">
            {select('recall', '自动召回', ['固定项与关键词', '仅固定项', '关闭'])}
            {toggle('lookup', '允许模型主动查找记忆')}
            {number('history', '使用记录保留时间', '天', 1, 3650)}
          </Group>
          <Group title="单次请求上限">
            {number('top', '最多召回', '条', 1, 50)}
            {number('tokens', '记忆总量', 'Token', 256, 64000)}
            {number('percent', '占上下文窗口的比例', '%', 1, 30)}
          </Group>
          <small>实际预算取记忆总量和上下文窗口比例中的较小值。</small>
        </>
      )
    return (
      <>
        <Group title={tab} caption="全站">
          {select('schedule', '整理频率', ['每周', '每月', '仅手动'])}
          {toggle('merge', '生成重复记忆合并建议')}
          {number('expire', '未使用多久后降低优先级', '天', 1, 3650)}
          {number('grace', '未确认建议保留时间', '天', 1, 3650)}
        </Group>
        <Group title="保留规则">
          <Row label="锁定的记忆">
            <small>跳过自动整理</small>
          </Row>
          <Row label="长期未使用的记忆">
            <small>降低优先级，保留原文</small>
          </Row>
          <Row label="失去来源的自动提取内容">
            <small>停用并重新核验</small>
          </Row>
        </Group>
      </>
    )
  }
  const personalTab = tab === '长期记忆'
  function actions() {
    return (
      <div className="acts">
        {tab === '记忆整理' && (
          <button type="button" className="link" onClick={() => void run({ op: 'organize' }, '已整理本人的记忆')}>
            立即整理我的记忆
          </button>
        )}
        <button
          type="button"
          className="action"
          onClick={() => {
            if (personalTab) personal(defaults)
            else if (tab === '提示词') update(key, '')
            else {
              const keys =
                tab === '记忆提取'
                  ? ['extract', 'run', 'model', 'redact']
                  : tab === '记忆召回'
                    ? ['recall', 'lookup', 'history', 'top', 'tokens', 'percent']
                    : ['schedule', 'merge', 'expire', 'grace']
              for (const k of keys) update(k as keyof Policy, policy[k as keyof Policy])
            }
          }}
        >
          重置
        </button>
        <button type="submit" className="action main">
          保存
        </button>
      </div>
    )
  }
  const save = () =>
    run(
      personalTab
        ? { op: 'preferences', revision: data.prefRevision, value: pref }
        : { op: 'policy', revision: data.revision, value: config },
      '保存成功',
    )
  const embedded = ['上下文压缩', '提示词', '数据库连接'].includes(tab)
  return (
    <>
      {data.admin && <Tabs values={sections} value={tab} change={chooseTab} />}
      <div className="form">
        {embedded && !(tab === '提示词' && key && data.connected) ? (
          panel()
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void save()
            }}
          >
            {panel()}
            {!embedded && data.connected && actions()}
          </form>
        )}
      </div>
    </>
  )
}
