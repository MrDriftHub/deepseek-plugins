import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Api, scopeName, type Doc, type Library, type Hit } from './transport/api'
import { Highlight, Icon, Menu, Name, useNotice, type MenuItem } from './components/components'
import { Dialog, type DialogState } from './components/dialogs'
import { Select } from './components/Select'
import { QueueDialog, UploadDialog, useImportQueue } from './documents/Upload'
import { DocumentList } from './documents/DocumentList'
import { libraryInfo, useExtensionPage, type ExtensionProps, type SearchInfo } from './transport/extensions'

// Fusion scores have a query-dependent scale. Use the strongest returned hit as reference.
function similarity(hit: Hit, hits: readonly Hit[]) {
  let value = hit.score
  if (hit.scoreKind === '全文分') value = value / (1 + value)
  if (hit.scoreKind === '排序分') value = hits[0].score > 0 ? value / hits[0].score : 0
  if (hit.scoreKind === '重排分' && hits.some(h => h.score < 0 || h.score > 1)) {
    value = 1 / (1 + Math.exp(-value))
  }
  return (Math.min(1, Math.max(0, value)) * 100).toFixed(2) + '%'
}

export function Page({ api, pages, renderSlot, rights }: ExtensionProps & { api: Api; rights: { edit: boolean; search: boolean; documents: boolean } }) {
  const [libraries, setLibraries] = useState<Library[]>([]),
    [author, setAuthor] = useState(''),
    [selected, setSelected] = useState('')
  const [query, setQuery] = useState(''),
    [scope, setScope] = useState(''),
    [submitted, setSubmitted] = useState(''),
    [result, setResult] = useState<SearchInfo>()
  const [loading, setLoading] = useState(true),
    [searching, setSearching] = useState(false),
    [error, setError] = useState(''),
    [dialog, setDialog] = useState<DialogState | { kind: 'upload' } | { kind: 'queue' }>()
  const [reader, setReader] = useState('')
  const readerFrame = useRef<HTMLIFrameElement>(null)
  useEffect(() => {
    if (!reader) return
    function close(e: MessageEvent) {
      if (e.origin === location.origin && e.source === readerFrame.current?.contentWindow && e.data === 'uir-close-reader') setReader('')
    }
    window.addEventListener('message', close)
    return () => window.removeEventListener('message', close)
  }, [reader])
  const [refresh, setRefresh] = useState(0),
    searchToken = useRef(0),
    input = useRef<HTMLInputElement>(null)
  const { notify, toast } = useNotice(dialog?.kind === 'upload' || dialog?.kind === 'queue')
  const lib = libraries.find((l) => l.id === selected)
  const scoped = lib ?? libraries.find((l) => l.id === scope)
  const { page, actions, back, container } = useExtensionPage(pages, scoped, result)
  const searchScope = result && { search: result, library: scoped && libraryInfo(scoped) }
  const invalidate = useCallback(() => setRefresh((n) => n + 1), [])
  const { queue, refresh: refreshQueue, queued } = useImportQueue(api, rights.documents && lib?.owned && !lib.deleting ? lib.id : '', notify, invalidate)
  const queueSize = queue.jobs.length
  useEffect(() => {
    let current = true
    setLoading(true)
    setError('')
    api
      .call<{ user: string; libraries: Library[] }>('libraries')
      .then((data) => {
        if (!current) return
        setAuthor(data.user)
        setLibraries(data.libraries)
        if (selected && !data.libraries.some((l) => l.id === selected && !l.deleting)) select('')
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
    if (selected || loading || !libraries.some((l) => l.deleting)) return
    const timer = setTimeout(invalidate, 1800)
    return () => clearTimeout(timer)
  }, [libraries, selected, loading, invalidate, refresh])
  useEffect(
    () => () => {
      searchToken.current++
    },
    [],
  )
  function clearSearch() {
    searchToken.current++
    setSearching(false)
    setResult(undefined)
    setSubmitted('')
    setError('')
  }
  function select(id: string) {
    clearSearch()
    setDialog(undefined)
    setQuery('')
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
    setResult(undefined)
    setSubmitted(query)
    try {
      const path = selected ? 'libraries/' + encodeURIComponent(selected) + '/search' : 'search'
      const result = await api.call<{ results: Hit[]; requestId: string; notice?: string; scope: SearchInfo['scope'] }>(
        path,
        selected ? { query } : { query, libraryId: scope || undefined },
      )
      if (token !== searchToken.current) return
      setResult(Object.freeze({
        query, requestId: result.requestId,
        scope: Object.freeze({ kind: result.scope.kind, libraryIds: Object.freeze([...result.scope.libraryIds]) }),
        hits: Object.freeze(result.results.map(hit => Object.freeze(hit))),
      }))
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
    if (!['moving', 'uploading', 'deleting'].includes(doc.status))
      actions.push({ label: '下载', run: () => {
        const link = document.createElement('a')
        link.href = '/api/ui-rag/files/' + encodeURIComponent(doc.id)
        link.download = doc.name
        link.click()
      } })
    if (!rights.documents || !l.owned || !doc.owned) return actions
    if (['failed', 'moving', 'deleting', 'uploading'].includes(doc.status))
      actions.push({ label: '重试', run: () => void retry(doc) })
    actions.push({ label: '删除', danger: true, run: () => setDialog({ kind: 'delete-doc', doc, lib: l }) })
    return actions
  }
  // Keep the source view mounted so returning restores the query, pagination and scroll position.
  const content = (
    <main hidden={!!page} className={'uir uir-page' + (lib && !submitted ? ' uir-document-page' : '')}>
      {reader && <iframe ref={readerFrame} title="文档预览" className="uir-reader" src={reader} />}
      <div className="uir-content" style={reader ? { display: 'none' } : undefined}>
        <header className="uir-head">
          <h1>{lib?.name || '知识库'}</h1>
          {lib ? (
            <div className="uir-head-actions">
              {!lib.closing && !lib.deleting &&
                renderSlot('rag.library.actions', actions({ library: libraryInfo(lib) }))}
              <button className="uir-primary" aria-label="返回知识库" onClick={() => select('')}>
                <Icon kind="back" size={15} />
                返回
              </button>
              {rights.documents && lib.owned && <div className="uir-upload-action">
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
            <div className="uir-head-actions">
              {renderSlot('rag.home.actions', actions({}))}
              {rights.edit && <button className="uir-primary" onClick={() => setDialog({ kind: 'create' })}>
                <Icon kind="plus" size={15} />
                创建
              </button>}
            </div>
          )}
        </header>
        {rights.search && <form className="uir-search" onSubmit={search}>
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
        </form>}
        {error && (
          <p role="alert" className="uir-error">
            {error}
          </p>
        )}
        {lib && <DocumentList key={lib.id} api={api} lib={lib} visible={!submitted}
          refresh={refresh} notify={notify} docActions={docActions} openPreview={setReader} />}
        {submitted ? (
          <div className="uir-hits" aria-live="polite">
            {searchScope && <div className="uir-search-actions">
              {renderSlot('rag.search.actions', actions(searchScope))}
            </div>}
            {searchScope?.search.hits.map((h, i, hits) => {
              const [path, fragment] = h.url.split('#')
              const params = new URLSearchParams(fragment)
              params.set('q', submitted)
              params.set('hit', h.text.trim().slice(0, 160))
              const href = path + '#' + params.toString()
              return (
                <div className="uir-result" key={searchScope.search.requestId + '-' + i}>
                  <a className="uir-hit" href={href} onClick={e => {
                    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
                    e.preventDefault()
                    setReader(href)
                  }}>
                    <Icon kind="file" size={19} />
                    <div className="uir-hitbody">
                      <div className="uir-hithead">
                        <Name value={h.name} />
                        <div className="uir-meta">
                          <span title={h.library}>{h.library}</span>
                          <span>相似度 {similarity(h, hits)}</span>
                        </div>
                      </div>
                      <p>
                        <Highlight text={h.text} query={submitted} />
                      </p>
                    </div>
                  </a>
                  <div className="uir-hit-actions">
                    {renderSlot('rag.search.hit.actions', actions({ ...searchScope, hit: h, rank: i + 1 }))}
                  </div>
                </div>
              )
            })}
            {result && !result.hits.length && !error && <p className="uir-empty">当前范围内未找到匹配片段</p>}
          </div>
        ) : !lib && (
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
                  disabled={!rights.edit || l.deleting}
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
                  {rights.edit && l.owned && (!l.deleting || l.deletionError) && (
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
        {!lib && !submitted && !loading && !libraries.length && !error && (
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
  return (
    <>
      {content}
      {page && (
        <main ref={container} tabIndex={-1} className="uir-extension-page">
          {renderSlot('rag.page', { ...page.origin, params: page.params, back }, { entryKey: page.key })}
        </main>
      )}
    </>
  )
}
