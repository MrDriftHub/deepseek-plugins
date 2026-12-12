import { useEffect, useState, type ReactNode } from 'react'
import { Api, type Config, type Chunking, type Section, type Model, type Store, type Retrieval, type Rerank } from './api'
import { Select } from './Select'
import { FieldTitle } from './FieldTitle'
import { PromptField } from './PromptField'
import { ChunkFields, ChunkStrategy } from './ChunkFields'
import { useNotice } from './components'
const tabs: [Section, string][] = [
  ['model', '向量模型'],
  ['rerank', '重排模型'],
  ['store', '向量存储'],
  ['chunking', '文档分块'],
  ['retrieval', '检索'],
  ['prompt', '提示词'],
]
const rankProviders = {
  custom: { name: '自托管', address: 'http://rerank:8080/v1/rerank', model: 'BAAI/bge-reranker-v2-m3' },
  jina: {
    name: 'Jina AI',
    address: 'https://api.jina.ai/v1/rerank',
    model: 'jina-reranker-v2-base-multilingual',
  },
  cohere: { name: 'Cohere', address: 'https://api.cohere.com/v2/rerank', model: 'rerank-v3.5' },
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
    [data, setData] = useState<Config>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const { notify, toast } = useNotice()
  useEffect(() => {
    let live = true
    api.call<Config>('settings').then(
      (v) => {
        if (live) setData(v)
      },
      (e) => {
        if (live) setError(e.message)
      },
    )
    return () => {
      live = false
    }
  }, [api])
  const model = data?.model,
    store = data?.store,
    engine = data && store && data.engines[store.engine],
    retrieval = data?.retrieval,
    rank = data?.rerank
  function modelChange(change: Partial<Model>) {
    setData((d) => d && { ...d, model: { ...d.model, ...change, dimension: 0 } })
  }
  function rankChange(change: Partial<Rerank>) {
    setData((d) => d && { ...d, rerank: { ...d.rerank, ...change } })
  }
  function storeChange(change: Partial<Store>) {
    setData((d) => d && { ...d, store: { ...d.store, ...change } })
  }
  function chunkChange(change: Partial<Chunking>) {
    setData((d) => d && { ...d, chunking: { ...d.chunking, ...change } })
  }
  function retrieveChange(change: Partial<Retrieval>) {
    setData((d) => d && { ...d, retrieval: { ...d.retrieval, ...change } })
  }
  async function submit(test: boolean) {
    if (!data || busy) return
    setBusy(true)
    setError('')
    try {
      const input = { tab, revision: data.revision, input: data[tab], test }
      if (test) {
        const result = await api.call<{ dimension?: number }>('settings', input)
        if (result.dimension)
          setData((d) => d && { ...d, model: { ...d.model, dimension: result.dimension! } })
        notify(
          result.dimension
            ? '测试成功，输出 ' + result.dimension + ' 维'
            : tab === 'rerank'
              ? '重排测试成功'
              : '连接成功',
        )
      } else {
        const saved = await api.call<Config>('settings', input)
        setData((d) => d && { ...d, revision: saved.revision, [tab]: saved[tab] })
        notify('已保存')
      }
    } catch (e) {
      notify((e as Error).message, false)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="uir uir-settings">
      <h2>RAG 设置</h2>
      <nav className="uir-tabs" aria-label="RAG 配置" role="tablist">
        {tabs.map(([key, text]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            disabled={busy}
            onClick={() => setTab(key)}
          >
            {text}
          </button>
        ))}
      </nav>
      {error && (
        <p role="alert" className="uir-error">
          {error}
        </p>
      )}
      {data && model && store && engine && retrieval && rank && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void submit(false)
          }}
        >
          <fieldset className="uir-fields" disabled={busy}>
            {tab === 'model' ? (
              <>
                <div className="uir-pair">
                  <Field label="模型">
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
                    placeholder={rankProviders[rank.provider].model}
                    onChange={(e) => rankChange({ model: e.target.value })}
                  />
                </Field>
                <Field label="API 密钥">
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={rank.key ?? ''}
                    placeholder={rank.hasSecret ? '已配置，留空保留' : '输入 API 密钥'}
                    onChange={(e) => rankChange({ key: e.target.value })}
                  />
                </Field>
                <Field label="API 地址" hint="填写重排接口的完整地址。">
                  <input
                    aria-label="重排 API 地址"
                    required={!!rank.model.trim()}
                    value={rank.address}
                    placeholder={rankProviders[rank.provider].address}
                    onChange={(e) => rankChange({ address: e.target.value })}
                  />
                </Field>
              </>
            ) : tab === 'store' ? (
              <>
                <Field label="存储引擎">
                  <Select
                    label="存储引擎"
                    value={store.engine}
                    disabled={busy}
                    options={Object.entries(data.engines).map(([id, e]) => ({ id, name: e.label }))}
                    onChange={(id) => {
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
                </Field>
                <Field label="连接地址" hint="留空使用部署环境的向量库连接。">
                  <input
                    value={store.address}
                    placeholder={engine.addressExample}
                    onChange={(e) => storeChange({ address: e.target.value })}
                  />
                </Field>
                {store.engine === 'pgvector' && (
                  <Field label="数据库架构" hint="填写向量数据库中已有的 schema 名称。留空使用部署配置。">
                    <input
                      value={store.schema ?? ''}
                      placeholder="例如 dsh"
                      autoCapitalize="none"
                      spellCheck={false}
                      onChange={(e) => storeChange({ schema: e.target.value })}
                    />
                  </Field>
                )}
                <Field label="访问凭据">
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={store.key ?? ''}
                    disabled={!store.address.trim()}
                    placeholder={
                      !store.address.trim()
                        ? '使用部署环境的凭据'
                        : store.hasSecret
                          ? '已配置，留空保留'
                          : '数据库密码'
                    }
                    onChange={(e) => storeChange({ key: e.target.value })}
                  />
                </Field>
                <div className="uir-pair">
                  <Field label="索引类型" hint={engine.indexHint}>
                    <Select
                      label="索引类型"
                      disabled={busy}
                      value={store.index}
                      options={Object.entries(engine.indexes).map(([id, name]) => ({ id, name }))}
                      onChange={(value) => storeChange({ index: value })}
                    />
                  </Field>
                  <Field label="距离度量">
                    <Select
                      label="距离度量"
                      disabled={busy}
                      value={store.metric}
                      options={Object.entries(engine.metrics).map(([id, name]) => ({ id, name }))}
                      onChange={(value) => storeChange({ metric: value })}
                    />
                  </Field>
                </div>
              </>
            ) : tab === 'chunking' ? (
              <ChunkFields
                config={data.chunking}
                busy={busy}
                change={chunkChange}
              />
            ) : tab === 'prompt' ? (
              <PromptField value={data.prompt.text} change={text => setData({ ...data, prompt: { text } })} />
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
          <footer className={'uir-settings-actions ' + tab}>
            {tab === 'chunking' && (
              <ChunkStrategy config={data.chunking} busy={busy} change={chunkChange} />
            )}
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
                disabled={busy}
                value={rank.provider}
                options={Object.entries(rankProviders).map(([id, p]) => ({ id, name: p.name }))}
                onChange={(value) =>
                  rankChange({
                    provider: value as Rerank['provider'],
                    model: '',
                    address: '',
                    key: '',
                    hasSecret: false,
                  })
                }
              />
            )}
            {(tab === 'model' || tab === 'store' || tab === 'rerank') && (
              <button
                type="button"
                disabled={busy || (tab === 'rerank' && (!rank.model.trim() || !rank.address.trim()))}
                onClick={() => void submit(true)}
              >
                测试
              </button>
            )}
            <button type="submit" className="uir-primary" disabled={busy}>
              保存
            </button>
          </footer>
        </form>
      )}
      {toast}
    </section>
  )
}
