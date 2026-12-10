import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Api, original, scopeName, type Doc, type Library, type Hit } from './api'
import { Highlight, Icon, Menu, Name, useNotice, type MenuItem } from './components'
import { Dialog, type DialogState } from './dialogs'
import { Select } from './Select'
import { QueueDialog, UploadDialog, useImportQueue } from './Upload'
import { ActionMenu } from './QueueActions'

const statusLabels: Record<string, string> = {
  queued: '等待索引',
  indexing: '索引中',
  ready: '已就绪',
  failed: '索引失败',
  moving: '迁移中',
  deleting: '删除中',
  uploading: '上传中',
}
export function Page({ api }: { api: Api }) {
  const [libraries, setLibraries] = useState<Library[]>([]),
    [author, setAuthor] = useState(''),
    [selected, setSelected] = useState(''),
    [docs, setDocs] = useState<Doc[]>([])
  const [query, setQuery] = useState(''),
    [scope, setScope] = useState(''),
    [submitted, setSubmitted] = useState(''),
    [hits, setHits] = useState<Hit[] | null>(null)
  const [loading, setLoading] = useState(true),
    [searching, setSearching] = useState(false),
    [error, setError] = useState(''),
    [dialog, setDialog] = useState<DialogState | { kind: 'upload' } | { kind: 'queue' }>()
  const [refresh, setRefresh] = useState(0),
    searchToken = useRef(0),
    input = useRef<HTMLInputElement>(null)
  const { notify, toast } = useNotice()
  const lib = libraries.find((l) => l.id === selected)
  const invalidate = useCallback(() => setRefresh((n) => n + 1), [])
  const { queue, refresh: refreshQueue, queued } = useImportQueue(api, lib?.owned && !lib.deleting ? lib.id : '', notify, invalidate)
  const queueSize = queue.jobs.length
  useEffect(() => {
    let current = true
    setLoading(true)
    setError('')
    api
      .call<{ user: string; libraries: Library[] }>('libraries')
      .then(async (data) => {
        if (!current) return
        setAuthor(data.user)
        setLibraries(data.libraries)
        if (selected) {
          if (!data.libraries.some((l) => l.id === selected && !l.deleting)) {
            select('')
            return
          }
          const result = await api.call<{ documents: Doc[] }>(
            'documents?library=' + encodeURIComponent(selected),
          )
          if (current) setDocs(result.documents)
        }
      })
      .catch((e) => {
        if (current) setError(e.message)
      })
      .finally(() => {
        if (current) setLoading(false)
      })
    return () => {
      current = false
    }
  }, [api, selected, refresh])
  useEffect(() => {
    if (scope && !libraries.some((l) => l.id === scope && l.enabled && !l.closing)) {
      setScope('')
      if (!selected) clearSearch()
    }
  }, [libraries, scope, selected])
  useEffect(() => {
    const pending = selected
      ? docs.some((d) => ['queued', 'indexing', 'deleting', 'moving', 'uploading'].includes(d.status))
      : libraries.some((l) => l.deleting)
    if (!pending || loading) return
    const timer = setTimeout(invalidate, 1800)
    return () => clearTimeout(timer)
  }, [docs, libraries, selected, loading, invalidate, refresh])
  useEffect(
    () => () => {
      searchToken.current++
    },
    [],
  )
  function clearSearch() {
    searchToken.current++
    setSearching(false)
    setHits(null)
    setSubmitted('')
    setError('')
  }
  function select(id: string) {
    clearSearch()
    setDialog(undefined)
    setQuery('')
    setDocs([])
    setSelected(id)
  }
  async function search(e: FormEvent) {
    e.preventDefault()
    if (!query.trim()) {
      clearSearch()
      input.current?.focus()
      return
    }
    const token = ++searchToken.current
    setError('')
    setSearching(true)
    setHits([])
    setSubmitted(query)
    try {
      const path = selected ? 'libraries/' + encodeURIComponent(selected) + '/search' : 'search'
      const result = await api.call<{ results: Hit[]; notice?: string }>(
        path,
        selected ? { query } : { query, libraryId: scope || undefined },
      )
      if (token !== searchToken.current) return
      setHits(result.results)
      if (result.notice) notify(result.notice)
    } catch (e) {
      if (token === searchToken.current) setError((e as Error).message)
    } finally {
      if (token === searchToken.current) setSearching(false)
    }
  }
  async function toggle(l: Library) {
    try {
      await api.call('libraries', { action: 'toggle', id: l.id, enabled: !l.enabled })
      if (l.enabled && scope === l.id) setScope('')
      invalidate()
    } catch (e) {
      notify((e as Error).message, false)
    }
  }
  async function retry(doc: Doc) {
    try {
      await api.call('documents', { action: 'retry', id: doc.id })
      invalidate()
    } catch (e) {
      if (doc.status === 'deleting') invalidate()
      notify((e as Error).message, false)
    }
  }
  async function retryLibraryDeletion(id: string) {
    try {
      await api.call('libraries', { action: 'delete', id })
      notify('正在重试删除')
    } catch (e) {
      notify((e as Error).message, false)
    } finally {
      invalidate()
    }
  }
  function docActions(doc: Doc, l: Library): MenuItem[] {
    const actions: MenuItem[] = []
    if (!['uploading', 'moving', 'deleting'].includes(doc.status))
      actions.push({ label: '编辑', run: () => setDialog({ kind: 'edit-doc', doc, lib: l }) })
    if (['failed', 'moving', 'deleting', 'uploading'].includes(doc.status))
      actions.push({ label: '重试', run: () => void retry(doc) })
    actions.push({ label: '删除', danger: true, run: () => setDialog({ kind: 'delete-doc', doc, lib: l }) })
    return actions
  }
  return (
    <main className={'uir uir-page' + (lib && hits === null ? ' uir-document-page' : '')}>
      <div className="uir-content">
        <header className="uir-head">
          <h1>{lib?.name || '知识库'}</h1>
          {lib ? (
            <div className="uir-head-actions">
              <button className="uir-primary" aria-label="返回知识库" onClick={() => select('')}>
                <Icon kind="back" size={15} />
                返回
              </button>
              {lib.owned && <div className="uir-upload-action">
                <button className="uir-primary" disabled={lib.closing} onClick={() => setDialog({ kind: 'upload' })}>
                  <Icon kind="plus" size={15} />
                  上传
                </button>
                {queueSize > 0 && <button type="button" className="uir-queue-count" title="查看上传队列"
                  aria-label={`查看上传队列，${queueSize} 项任务`} onClick={() => {
                    refreshQueue()
                    setDialog({ kind: 'queue' })
                  }}>
                  {queueSize}
                </button>}
              </div>}
            </div>
          ) : (
            <button className="uir-primary" onClick={() => setDialog({ kind: 'create' })}>
              <Icon kind="plus" size={15} />
              创建
            </button>
          )}
        </header>
        <form className="uir-search" onSubmit={search}>
          <div className="uir-searchfield">
            <Icon kind="search" size={17} />
            <input
              aria-label="检索文档内容"
              placeholder={lib ? '输入问题或关键词，检索本库文档' : '输入问题或关键词，检索文档内容'}
              value={query}
              ref={input}
              maxLength={1000}
              onChange={(e) => {
                setQuery(e.target.value)
                if (!e.target.value.trim()) clearSearch()
              }}
            />
            {query && (
              <button
                type="button"
                className="uir-icon"
                aria-label="清空检索"
                onClick={() => {
                  setQuery('')
                  clearSearch()
                  input.current?.focus()
                }}
              >
                ×
              </button>
            )}
            {!lib && (
              <Select
                label="检索范围"
                inline
                options={[
                  { id: '', name: '全部可访问的库' },
                  ...libraries.filter((l) => l.enabled && !l.closing),
                ]}
                value={scope}
                onChange={(id) => {
                  setScope(id)
                  clearSearch()
                }}
              />
            )}
          </div>
          <button className="uir-primary" disabled={searching}>
            {searching ? '检索中…' : '检索'}
          </button>
        </form>
        {error && (
          <p role="alert" className="uir-error">
            {error}
          </p>
        )}
        {lib && hits === null ? (
          <div className="uir-tablewrap" role="region" aria-label="文档列表" tabIndex={0}>
            <table className="uir-table">
              <thead>
                <tr>
                  {['文件名', '作者', '可见范围', '索引状态', '更新日期', '操作'].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {docs.map((doc) => (
                  <tr key={doc.id}>
                    <td>
                      <div className="uir-file">
                        <Icon kind="file" size={16} />
                        {['moving', 'uploading', 'deleting'].includes(doc.status) ? (
                          <Name value={doc.name} />
                        ) : (
                          <a href={original(doc.id)} target="_blank" rel="noreferrer">
                            <Name value={doc.name} />
                          </a>
                        )}
                      </div>
                    </td>
                    <td>{doc.author}</td>
                    <td>{scopeName(doc.visibility)}</td>
                    <td title={doc.message || ''}>
                      <span className={'uir-status ' + doc.status}>
                        {doc.rebuilding && ['queued', 'indexing', 'failed'].includes(doc.status)
                          ? (
                              { queued: '等待重建', indexing: '重建中', failed: '重建失败' } as Record<
                                string,
                                string
                              >
                            )[doc.status]
                          : doc.textOnly
                            ? '可全文检索'
                            : statusLabels[doc.status]}
                      </span>
                    </td>
                    <td>{new Date(doc.updated).toLocaleDateString('zh-CN')}</td>
                    <td>
                      {lib.owned && doc.owned && <ActionMenu compact label={doc.name + '的更多操作'}
                        actions={docActions(doc, lib)} />}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!loading && !docs.length && !error && <p className="uir-empty">库内还没有文档</p>}
          </div>
        ) : hits !== null ? (
          <div className="uir-hits" aria-live="polite">
            {hits.map((h, i) => (
              <a className="uir-hit" key={h.id + '-' + i} href={h.url} target="_blank" rel="noreferrer">
                <Icon kind="file" size={19} />
                <div className="uir-hitbody">
                  <div className="uir-hithead">
                    <Name value={h.name} />
                    <div className="uir-meta">
                      <span title={h.library}>{h.library}</span>
                      <span>{h.author}</span>
                      <span title={h.locator}>{h.locator}</span>
                      <span>
                        {h.scoreKind} {h.score.toFixed(4)}
                      </span>
                    </div>
                  </div>
                  <p>
                    <Highlight text={h.text} query={submitted} />
                  </p>
                </div>
              </a>
            ))}
            {!searching && !hits.length && !error && <p className="uir-empty">当前范围内未找到匹配片段</p>}
          </div>
        ) : (
          <ul className="uir-grid">
            {libraries.map((l, i) => (
              <li key={l.id} className="uir-card">
                <span className={'uir-tile tone' + (i % 4)}>
                  <Icon size={19} />
                </span>
                <button className="uir-title" disabled={l.deleting} onClick={() => select(l.id)}>
                  {l.name}
                </button>
                <button
                  className="uir-switch"
                  type="button"
                  role="switch"
                  disabled={l.deleting}
                  aria-checked={l.enabled}
                  aria-label={l.name + '参与跨库检索'}
                  onClick={() => void toggle(l)}
                  title="参与跨库检索"
                >
                  <i />
                </button>
                <p className="uir-desc" onClick={l.deleting ? undefined : () => select(l.id)}>
                  {l.description}
                </p>
                <footer>
                  <span title={l.author}>{l.author}</span>
                  <span>·</span>
                  {l.deleting ? <span role="status">{l.deletionError || '删除中…'}</span> : <span>{l.count} 份文档</span>}
                  <span className="uir-visibility">{scopeName(l.visibility)}</span>
                  {l.owned && (!l.deleting || l.deletionError) && (
                    <Menu
                      label={l.name + '的更多操作'}
                      actions={l.deleting ? [
                        { label: '重试删除', danger: true, run: () => void retryLibraryDeletion(l.id) },
                      ] : [
                        { label: '编辑', run: () => setDialog({ kind: 'edit', lib: l }) },
                        { label: '删除', danger: true, run: () => setDialog({ kind: 'delete-library', lib: l }) },
                      ]}
                    />
                  )}
                </footer>
              </li>
            ))}
          </ul>
        )}
        {!lib && hits === null && !loading && !libraries.length && !error && (
          <p className="uir-empty">还没有可访问的知识库</p>
        )}
        {loading && !libraries.length && (
          <p className="uir-empty" role="status">
            正在加载…
          </p>
        )}
        {dialog?.kind === 'upload' && lib?.owned && (
          <UploadDialog lib={lib} api={api} notify={notify} toast={toast} queued={queued}
            close={() => setDialog(undefined)} />
        )}
        {dialog?.kind === 'queue' && lib?.owned && (
          <QueueDialog queue={queue} api={api} notify={notify} toast={toast} refreshed={refreshQueue} queued={queued}
            close={() => setDialog(undefined)} />
        )}
        {dialog && dialog.kind !== 'upload' && dialog.kind !== 'queue' && (
          <Dialog
            state={dialog}
            api={api}
            author={author}
            refresh={invalidate}
            close={() => setDialog(undefined)}
            done={(msg) => {
              setDialog(undefined)
              invalidate()
              notify(msg)
            }}
          />
        )}
        {dialog?.kind !== 'upload' && dialog?.kind !== 'queue' && toast}
      </div>
    </main>
  )
}
