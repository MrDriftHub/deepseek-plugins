import { useEffect } from 'react'
import { Api, type Config, type Model, type ModelSwitch } from '../transport/api'
import { Modal } from '../components/components'

export type SwitchAction = 'retry' | 'cancel'

// Poll only while the settings panel is mounted and a job exists. A write
// invalidates any pending read, even when a retry keeps the original job ID.
export function useSwitchProgress(
  api: Api,
  job: ModelSwitch | undefined,
  busy: boolean,
  update: (value: Config) => void,
  notify: (text: string, ok?: boolean) => void,
) {
  useEffect(() => {
    if (!job || busy) return
    const { model: target, status } = job
    let live = true, warned = false
    let timer: ReturnType<typeof setTimeout>
    async function refresh() {
      try {
        const next = await api.call<Config>('settings')
        if (!live) return
        update(next)
        warned = false
        if (!next.modelSwitch) {
          const active = next.model
          if (active.provider === target.provider && active.address === target.address &&
            active.model === target.model && active.dimension === target.dimension) {
            notify('切换成功')
          } else notify('已取消切换')
          return
        }
      } catch {
        if (live && !warned) notify('切换进度更新失败', false)
        warned = true
      }
      if (live) schedule()
    }
    function schedule() {
      timer = setTimeout(refresh, warned || status === 'failed' ? 8000 : 2000)
    }
    schedule()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [api, job, busy, update, notify])
}

function modelInfo(model: Model) {
  const provider = model.provider === 'ollama' ? 'Ollama' : 'OpenAI'
  return model.dimension ? provider + ' · ' + model.dimension + ' 维' : provider
}

export type ModelChange = {
  current: Model
  target: Model
  revision: string
  input: Model
}

// Normalize the same way as the server. Invalid drafts go through normal
// validation, without displaying credentials from a malformed URL in a dialog.
export function pendingSwitch({ model: current, revision }: Config, draft: Model, required = false): ModelChange | undefined {
  let url: URL
  try { url = new URL(draft.address.trim()) } catch { return }
  const model = draft.model.trim()
  if (!model || !['http:', 'https:'].includes(url.protocol) ||
    url.username || url.password || url.search || url.hash) return
  const address = url.href.replace(/\/$/, '')
  const same = draft.provider === current.provider && model === current.model && address === current.address
  if (!required && (!current.dimension || (same && (!draft.dimension || draft.dimension === current.dimension)))) return
  // Display the normalized destination, but send the original draft just as
  // the Test action does. The server must normalize the address only once.
  const target = {
    provider: draft.provider, model, address, hasSecret: draft.hasSecret,
    dimension: required && same ? 0 : draft.dimension,
  }
  return { current, revision, target, input: draft }
}

function ModelPair({ current, target }: Pick<ModelChange, 'current' | 'target'>) {
  return (
    <dl className="uir-model-pair">
      <dt>当前模型</dt>
      <dd>
        {current.model || '未配置'}
        {current.model && <small>{modelInfo(current)} · {current.address}</small>}
      </dd>
      <dt>目标模型</dt>
      <dd>{target.model}<small>{modelInfo(target)} · {target.address}</small></dd>
    </dl>
  )
}

export function ConfirmModelChange({ change, close, confirm }: {
  change: ModelChange
  close: () => void
  confirm: () => void
}) {
  const { current, target } = change
  const action = current.dimension ? '切换' : '启用'
  const dimensionChanged = current.model === target.model && current.provider === target.provider &&
    current.address === target.address && current.dimension !== target.dimension
  return (
    <Modal title={action + '全局向量模型？'} className="uir-model-confirm" close={close}>
      <p>此操作影响<strong>所有用户的公共和私有知识库</strong>，文档访问权限保持不变。</p>
      <ModelPair current={current} target={target} />
      <p>
        {dimensionChanged && '模型的输出维度已变化。'}
        系统会将已发布文档的分块发送到目标服务，重新生成向量。
        {current.dimension > 0 && '校验通过前仍使用当前模型检索，切换成功后会清理旧索引。'}
      </p>
      <footer>
        <button type="button" onClick={close}>取消</button>
        <button type="button" className="uir-primary" onClick={confirm}>确认{action}</button>
      </footer>
    </Modal>
  )
}

export function SwitchProgress({ job, current }: { job: ModelSwitch; current: Model }) {
  const done = Math.min(job.total, job.completed + job.failed)
  const stage = job.status === 'failed' ? '切换失败'
    : job.status === 'verifying' ? '正在校验索引' : '正在构建索引'
  return (
    <div className="uir-model-switch">
      <div className="uir-model-switch-counts">
        <strong role="status" className={job.status === 'failed' ? 'uir-model-switch-failed' : undefined}>{stage}</strong>
        <span>{done} / {job.total} 份文档</span>
      </div>
      <progress aria-label="向量索引进度" value={done} max={Math.max(1, job.total)} />
      <div className="uir-model-switch-counts">
        <span>成功 {job.completed}</span>
        <span className={job.failed ? 'uir-model-switch-failed' : undefined}>失败 {job.failed}</span>
      </div>
      {job.message && <p role="alert" className="uir-model-switch-failed">{job.message}</p>}
      <ModelPair current={current} target={job.model} />
    </div>
  )
}
