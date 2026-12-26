import { useEffect, useState, type ReactNode } from 'react'
import { Api, ApiError, type Config, type Section, type Model, type Retrieval } from '../transport/api'
import {
  ConfirmModelChange, SwitchProgress, pendingSwitch, useSwitchProgress, type ModelChange, type SwitchAction,
} from './ModelSwitch'
import { StorageFields } from './StorageFields'
import { Select } from '../components/Select'
import { FieldTitle } from '../components/FieldTitle'
import { PromptField } from './PromptField'
import { CleaningFields } from './CleaningFields'
import { ChunkFields, ChunkStrategy } from './ChunkFields'
import { useNotice } from '../components/components'
const tabs: [Section, string][] = [
  ['model', '向量模型'],
  ['rerank', '重排模型'],
  ['store', '向量存储'],
  ['cleaning', '清洗'],
  ['chunking', '文档分块'],
  ['retrieval', '检索'],
  ['prompt', '提示词'],
]
const rankProviders = {
  bailian: {
    name: '阿里云百炼',
    address: 'https://dashscope.aliyuncs.com/api/v1/services/rerank/text-rerank/text-rerank',
    model: 'qwen3-rerank',
  },
  siliconflow: {
    name: '硅基流动',
    address: 'https://api.siliconflow.cn/v1/rerank',
    model: 'Qwen/Qwen3-Reranker-8B',
  },
  ollama: {
    name: 'Ollama',
    address: 'http://host.docker.internal:11435/v1/rerank',
    model: 'qllama/bge-reranker-v2-m3:latest',
  },
}
function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label>
      <FieldTitle text={label} hint={hint} />
      {children}
    </label>
  )
}
export function Settings({ api }: { api: Api }) {
  const [tab, setTab] = useState<Section>('model'),
    [saved, setSaved] = useState<Config>(),
    [sample, setSample] = useState(''),
    [preview, setPreview] = useState<string>(),
    [confirmation, setConfirmation] = useState<ModelChange>(),
    [drafts, setDrafts] = useState<Partial<Pick<Config, Section>>>({}),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const { notify, toast } = useNotice()
  useEffect(() => {
    let live = true
    setSaved(undefined)
    setSample('')
    setPreview(undefined)
    setConfirmation(undefined)
    setDrafts({})
    setError('')
    api.call<Config>('settings').then(
      (v) => {
        if (live) setSaved(v)
      },
      (e) => {
        if (live) setError(e.message)
      },
    )
    return () => {
      live = false
    }
  }, [api])
  // Server revisions and switch progress may change while another tab is being edited.
  const job = saved?.modelSwitch
  useSwitchProgress(api, job, busy, setSaved, notify)
  const data = saved && { ...saved, ...drafts }
  const changed = !!saved && !!drafts[tab] && JSON.stringify(drafts[tab]) !== JSON.stringify(saved[tab])
  const locked = !!job && tab === 'store'
  const model = data?.model,
    store = data?.store,
    engine = data && store && data.engines[store.engine],
    retrieval = data?.retrieval,
    rank = data?.rerank
  const preset = rank && rank.provider !== 'custom' ? rankProviders[rank.provider] : undefined
  function edit<T extends Section>(section: T) {
    return (change: Partial<Config[T]>) => {
      if (!saved) return
      setDrafts(d => ({ ...d, [section]: { ...saved[section], ...d[section], ...change } }))
    }
  }
  const storeChange = edit('store'), rankChange = edit('rerank'),
    chunkChange = edit('chunking'), retrieveChange = edit('retrieval')
  function modelChange(change: Partial<Model>) {
    edit('model')({ ...change, dimension: 0 })
  }
  async function submit(test: boolean, action?: SwitchAction, confirmed?: ModelChange) {
    if (!test && !action && !confirmed && !changed) return
    if (!saved || !data || busy || locked || (confirmation && !confirmed) || (tab === 'model' && job && !action)) return
    if (tab === 'model' && !test && !confirmed && !action) {
      const change = pendingSwitch(saved, data.model)
      if (change) {
        setConfirmation(change)
        return
      }
    }
    setConfirmation(undefined)
    setBusy(true)
    setError('')
    try {
      // Only submit the draft and settings revision that were shown in the modal.
      const input = {
        tab, test, revision: confirmed?.revision ?? data.revision,
        ...(confirmed && { confirmGlobal: true }),
        ...(action ? { action, jobId: job?.id } : { input: confirmed?.input ?? data[tab] }),
      }
      if (test) {
        if (tab === 'cleaning') {
          const result = await api.call<{ text: string }>('settings', { ...input, sample })
          setPreview(result.text)
          return
        }
        const result = await api.call<{ dimension?: number }>('settings', input)
        if (result.dimension) edit('model')({ dimension: result.dimension })
        notify(
          result.dimension
            ? '测试成功，输出 ' + result.dimension + ' 维'
            : tab === 'rerank'
              ? '重排测试成功'
              : '连接成功',
        )
      } else {
        const next = await api.call<Config>('settings', input)
        setSaved(next)
        setDrafts(d => {
          const remaining = { ...d }
          delete remaining[tab]
          return remaining
        })
        if (action === 'cancel') notify('已取消切换')
        else if (action === 'retry') notify('已开始重试')
        else notify(tab === 'model' && next.modelSwitch ? '已开始切换' : '已保存')
      }
    } catch (e) {
      // The server can discover a changed dimension during its probe, or
      // existing documents when a model is configured for the first time.
      if (e instanceof ApiError && e.status === 428 && tab === 'model' && !confirmed && !test && !action) {
        const change = pendingSwitch(saved, data.model, true)
        if (change) {
          setConfirmation(change)
          return
        }
      }
      notify((e as Error).message, false)
      // A switch may finish between the last poll and a save on another tab.
      if (e instanceof ApiError && e.status === 409)
        await api.call<Config>('settings').then(setSaved, () => {})
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="uir uir-settings" aria-label="RAG 设置">
      <div className="uir-settings-layout">
        <nav className="uir-settings-nav" aria-label="RAG 配置" role="tablist" aria-orientation="vertical"
          onKeyDown={event => {
            const buttons = event.currentTarget.querySelectorAll('button')
            const index = Array.from(buttons).findIndex(button => button === event.target)
            if (index < 0) return
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
              : event.key === 'ArrowDown' ? (index + 1) % buttons.length
              : event.key === 'ArrowUp' ? (index + buttons.length - 1) % buttons.length : -1
            if (next < 0) return
            event.preventDefault()
            buttons[next].focus()
            buttons[next].click()
          }}>
          {tabs.map(([key, text]) => (
            <button type="button" role="tab" key={key} aria-selected={tab === key}
              id={'uir-tab-' + key} aria-controls="uir-settings-panel" tabIndex={tab === key ? 0 : -1} disabled={busy}
              onClick={() => setTab(key)}>{text}</button>
          ))}
        </nav>
        <select className="uir-settings-select" aria-label="RAG 配置" value={tab} disabled={busy}
          onChange={event => setTab(event.currentTarget.value as Section)}>
          {tabs.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
        </select>
        <div className="uir-settings-content" id="uir-settings-panel" role="tabpanel" aria-labelledby={'uir-tab-' + tab}>
          {!saved && !error && <p role="status">正在加载设置…</p>}
          {error && (
            <p role="alert" className="uir-error">
              {error}
            </p>
          )}
          {job && saved && tab === 'model' ? (
            <>
              <div className="uir-fields">
                <SwitchProgress job={job} current={saved.model} />
              </div>
              <footer className="uir-settings-actions">
                <button type="button" disabled={busy} onClick={() => void submit(false, 'cancel')}>取消</button>
                {job.status === 'failed' && (
                  <button type="button" className="uir-primary" disabled={busy} onClick={() => void submit(false, 'retry')}>重试</button>
                )}
              </footer>
            </>
          ) : data && model && store && engine && retrieval && rank && (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                void submit(false)
              }}
            >
              {locked && (
                <div className="uir-model-switch-lock">
                  <span>向量模型切换期间无法更改存储设置</span>
                  <button type="button" disabled={busy} onClick={() => setTab('model')}>
                    {job?.status === 'failed' ? '查看失败原因' : '查看进度'}
                  </button>
                </div>
              )}
              <fieldset className="uir-fields" disabled={busy || locked}>
                {(tab === 'model' || tab === 'rerank') && (
                  <div className="uir-provider">
                    <span>供应商</span>
                    {tab === 'model' && (
                      <Select
                        label="向量模型供应商"
                        disabled={busy}
                        value={model.provider}
                        options={[
                          { id: 'openai', name: 'OpenAI' },
                          { id: 'ollama', name: 'Ollama' },
                        ]}
                        onChange={(value) =>
                          modelChange({
                            provider: value as Model['provider'],
                            address: '',
                            model: '',
                            key: '',
                            hasSecret: false,
                          })
                        }
                      />
                    )}
                    {tab === 'rerank' && (
                      <Select
                        label="重排模型供应商"
                        fallbackLabel="已保存的兼容接口"
                        disabled={busy}
                        value={rank.provider}
                        options={Object.entries(rankProviders).map(([id, p]) => ({ id, name: p.name }))}
                        onChange={(value) => {
                          const provider = value as keyof typeof rankProviders
                          const { model, address } = rankProviders[provider]
                          const previous = saved?.rerank
                          rankChange(previous?.provider === provider && previous.address
                            ? { ...previous, key: undefined }
                            : { provider, model, address, key: undefined, hasSecret: false })
                        }}
                      />
                    )}
                  </div>
                )}
                {tab === 'model' ? (
                  <>
                    <div className="uir-pair">
                      <Field label="模型" hint="所有用户的公共和私有知识库共用此模型。新索引通过校验前，仍使用当前模型检索。">
                        <input
                          required
                          value={model.model}
                          placeholder={model.provider === 'ollama' ? 'bge-m3' : 'text-embedding-3-small'}
                          onChange={(e) => modelChange({ model: e.target.value })}
                        />
                      </Field>
                      <Field label="输出维度">
                        <input readOnly value={model.dimension || ''} placeholder="测试后显示" />
                      </Field>
                    </div>
                    <Field label="API 密钥">
                      <input
                        type="password"
                        autoComplete="new-password"
                        value={model.key ?? ''}
                        placeholder={model.hasSecret ? '已配置，留空保留' : '输入 API 密钥'}
                        onChange={(e) => modelChange({ key: e.target.value })}
                      />
                    </Field>
                    <Field label="API 地址">
                      <input
                        required
                        value={model.address}
                        placeholder={
                          model.provider === 'ollama' ? 'http://ollama:11434' : 'https://api.openai.com/v1'
                        }
                        onChange={(e) => modelChange({ address: e.target.value })}
                      />
                    </Field>
                  </>
                ) : tab === 'rerank' ? (
                  <>
                    <Field label="模型" hint="保存模型后，检索结果会经过重排。清空模型并保存可关闭重排。">
                      <input
                        aria-label="重排模型名称"
                        maxLength={200}
                        value={rank.model}
                        placeholder={preset?.model ?? '输入重排模型名称'}
                        onChange={(e) => rankChange({ model: e.target.value })}
                      />
                    </Field>
                    <Field label="API 密钥">
                      <input
                        type="password"
                        autoComplete="new-password"
                        value={rank.key ?? ''}
                        placeholder={rank.hasSecret ? '已配置，留空保留' : rank.provider === 'ollama' ? '可选' : '输入 API 密钥'}
                        onChange={(e) => rankChange({ key: e.target.value })}
                      />
                    </Field>
                    <Field label="API 地址" hint={rank.provider === 'bailian'
                      ? '填写 DashScope 重排地址，可使用百炼业务空间专属域名。'
                      : '填写重排接口的完整地址。'}>
                      <input
                        aria-label="重排 API 地址"
                        required={!!rank.model.trim()}
                        value={rank.address}
                        placeholder={preset?.address ?? '输入重排接口地址'}
                        onChange={(e) => rankChange({
                          address: e.target.value,
                          hasSecret: !!saved?.rerank.hasSecret && rank.provider === saved.rerank.provider &&
                            e.target.value === saved.rerank.address,
                        })}
                      />
                    </Field>
                    {rank.provider === 'ollama' && (
                      <small>使用 Ollama 已下载的模型。请先在模型所在机器上启动 llama-server 的重排接口。</small>
                    )}
                  </>
                ) : tab === 'store' ? (
                  <>
                    <StorageFields
                      connection={store}
                      engines={data.engines}
                      busy={busy || locked}
                      schema={store.engine === 'pgvector' ? '例如 dsh' : undefined}
                      change={storeChange}
                      select={(id) => {
                        const next = data.engines[id]
                        storeChange({
                          engine: id,
                          address: '',
                          schema: '',
                          key: '',
                          hasSecret: false,
                          index: Object.keys(next.indexes)[0],
                          metric: Object.keys(next.metrics)[0],
                        })
                      }}
                    />
                    <div className="uir-pair">
                      <Field label="索引类型" hint={engine.indexHint}>
                        <Select
                          label="索引类型"
                          disabled={busy || locked}
                          value={store.index}
                          options={Object.entries(engine.indexes).map(([id, name]) => ({ id, name }))}
                          onChange={(value) => storeChange({ index: value })}
                        />
                      </Field>
                      <Field label="距离度量">
                        <Select
                          label="距离度量"
                          disabled={busy || locked}
                          value={store.metric}
                          options={Object.entries(engine.metrics).map(([id, name]) => ({ id, name }))}
                          onChange={(value) => storeChange({ metric: value })}
                        />
                      </Field>
                    </div>
                  </>
                ) : tab === 'cleaning' ? (
                  <CleaningFields config={data.cleaning} sample={sample} preview={preview}
                    change={patch => { setPreview(undefined); edit('cleaning')(patch) }}
                    setSample={text => { setPreview(undefined); setSample(text) }}
                    onPreview={() => void submit(true)} />
                ) : tab === 'chunking' ? (
                  <ChunkFields
                    config={data.chunking}
                    busy={busy}
                    change={chunkChange}
                  />
                ) : tab === 'prompt' ? (
                  <PromptField value={data.prompt.text} change={text => edit('prompt')({ text })} />
                ) : (
                  <>
                    <fieldset>
                      <legend>检索模式</legend>
                      {(
                        [
                          ['hybrid', '混合检索'],
                          ['vector', '向量检索'],
                          ['text', '全文检索'],
                        ] as const
                      ).map(([mode, name]) => (
                        <label className="uir-radio" key={mode}>
                          <input
                            type="radio"
                            name="uir-retrieval-mode"
                            checked={retrieval.mode === mode}
                            onChange={() => retrieveChange({ mode })}
                          />
                          {name}
                        </label>
                      ))}
                    </fieldset>
                    <div className="uir-pair">
                      {(
                        [
                          ['vectorCandidates', '向量候选数'],
                          ['textCandidates', '全文候选数'],
                        ] as const
                      ).map(([key, label]) => (
                        <Field key={key} label={label}>
                          <input
                            type="number"
                            min={1}
                            max={200}
                            required
                            disabled={retrieval.mode === (key === 'vectorCandidates' ? 'text' : 'vector')}
                            value={retrieval[key] || ''}
                            onChange={(e) => retrieveChange({ [key]: Number(e.target.value) })}
                          />
                        </Field>
                      ))}
                    </div>
                    <div className="uir-pair">
                      <Field label="融合算法" hint="按两路候选的排名计算倒数并相加">
                        <Select
                          label="融合算法"
                          disabled={busy || retrieval.mode !== 'hybrid'}
                          value={retrieval.fusion}
                          options={[
                            { id: 'rrf', name: 'RRF' },
                            { id: 'weighted-rrf', name: '加权 RRF' },
                          ]}
                          onChange={(value) => retrieveChange({ fusion: value as Retrieval['fusion'] })}
                        />
                      </Field>
                      <Field label="返回片段数">
                        <input
                          type="number"
                          min={1}
                          max={50}
                          required
                          value={retrieval.limit || ''}
                          onChange={(e) => retrieveChange({ limit: Number(e.target.value) })}
                        />
                      </Field>
                    </div>
                    {retrieval.mode === 'hybrid' && retrieval.fusion === 'weighted-rrf' && (
                      <div className="uir-pair">
                        <Field label="向量权重（%）" hint="全文权重取剩余比例。">
                          <input
                            type="number"
                            aria-label="向量权重"
                            min={0}
                            max={100}
                            step={1}
                            required
                            value={Number.isFinite(retrieval.vectorWeight) ? retrieval.vectorWeight : ''}
                            onChange={(e) => retrieveChange({ vectorWeight: e.target.valueAsNumber })}
                          />
                        </Field>
                        <Field label="全文权重（%）">
                          <input
                            readOnly
                            value={Number.isFinite(retrieval.vectorWeight) ? 100 - retrieval.vectorWeight : ''}
                          />
                        </Field>
                      </div>
                    )}
                    <Field label="单次读取字符上限" hint="rag_read 每次最多返回的正文字符数，范围 1–100000，默认 6000。超出时可续读。">
                      <input
                        type="number" min={1} max={100000} step={1} required
                        value={retrieval.readMaxCharacters || ''}
                        onChange={e => retrieveChange({ readMaxCharacters: Number(e.target.value) })}
                      />
                    </Field>
                  </>
                )}
              </fieldset>
              <footer className="uir-settings-actions">
                {tab === 'chunking' && (
                  <ChunkStrategy config={data.chunking} busy={busy} change={chunkChange} />
                )}
                {(tab === 'model' || tab === 'store' || tab === 'rerank') && (
                  <button
                    type="button"
                    disabled={busy || locked || (tab === 'rerank' && (!rank.model.trim() || !rank.address.trim()))}
                    onClick={() => void submit(true)}
                  >
                    测试
                  </button>
                )}
                <button type="submit" className="uir-primary" disabled={busy || locked || !changed}>
                  保存
                </button>
              </footer>
            </form>
          )}
        </div>
      </div>
      {confirmation && (
        <ConfirmModelChange
          change={confirmation}
          close={() => setConfirmation(undefined)}
          confirm={() => void submit(false, undefined, confirmation)}
        />
      )}
      {toast}
    </section>
  )
}
