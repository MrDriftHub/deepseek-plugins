import { useCallback, useEffect, useRef, useState } from 'react'
import { Api, ApiError, scopeName, type Doc, type Library } from '../transport/api'
import { Icon, Name, type MenuItem } from '../components/components'
import { ActionMenu } from './QueueActions'
import { Select } from '../components/Select'

const statusLabels: Record<string, string> = {
  queued: '等待索引',
  indexing: '索引中',
  ready: '已就绪',
  failed: '索引失败',
  moving: '迁移中',
  deleting: '删除中',
  uploading: '上传中',
}
const columns = ['文件名', '作者', '可见范围', '索引状态', '更新日期', '操作']
const pageSizes = [20, 50, 100].map(size => ({ id: String(size), name: `每页 ${size} 条` }))
interface DocumentPage {
  documents: Doc[]
  total: number
  page: number
  pageSize: number
}

export function DocumentList({ api, lib, visible, refresh, notify, docActions, openPreview }: {
  api: Api
  lib: Library
  visible: boolean
  refresh: number
  notify: (text: string, ok?: boolean) => void
  openPreview: (url: string) => void
  docActions: (doc: Doc, lib: Library) => MenuItem[]
}) {
  const [result, setResult] = useState<DocumentPage>()
  const [busy, setBusy] = useState(true)
  const [failed, setFailed] = useState(false)
  const requested = useRef({ page: 1, pageSize: 50 })
  const active = useRef<AbortController | null>(null)
  const tableRef = useRef<HTMLDivElement>(null)

  const load = useCallback(async (position = requested.current) => {
    active.current?.abort()
    const controller = new AbortController()
    active.current = controller
    requested.current = position
    setBusy(true)
    setFailed(false)
    try {
      const params = new URLSearchParams({
        library: lib.id, page: String(position.page), pageSize: String(position.pageSize),
      })
      const data = await api.call<DocumentPage>('documents?' + params, undefined, undefined, controller.signal)
      if (controller.signal.aborted) return
      requested.current = { page: data.page, pageSize: data.pageSize }
      setResult(data)
    } catch (err) {
      if (controller.signal.aborted) return
      if (err instanceof ApiError && [401, 403, 404].includes(err.status)) setResult(undefined)
      setFailed(true)
    } finally {
      if (!controller.signal.aborted) setBusy(false)
    }
  }, [api, lib.id])

  useEffect(() => {
    if (!visible) return
    void load()
    return () => active.current?.abort()
  }, [visible, refresh, load])
  useEffect(() => {
    if (!visible || busy || failed || !result?.documents.some(doc =>
      ['queued', 'indexing', 'deleting', 'moving', 'uploading'].includes(doc.status))) return
    const timer = setTimeout(() => void load(), 1800)
    return () => clearTimeout(timer)
  }, [visible, busy, failed, result, load])
  useEffect(() => {
    if (failed && result) notify('文档列表加载失败', false)
  }, [failed, result, notify])
  useEffect(() => {
    if (tableRef.current) tableRef.current.scrollTop = 0
  }, [result?.page, result?.pageSize])

  if (!visible) return null
  const page = result?.page ?? 1
  const pageSize = result?.pageSize ?? 50
  const pages = Math.max(1, Math.ceil((result?.total ?? 0) / pageSize))
  const numbers = [...new Set([1, page - 1, page, page + 1, pages])]
    .filter(n => n >= 1 && n <= pages).sort((a, b) => a - b)
  return (
    <>
      <div ref={tableRef} className="uir-tablewrap" role="region" aria-busy={busy} aria-label="文档列表" tabIndex={0}>
        <table className="uir-table">
          <thead>
            <tr>
              {columns.map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {busy && !result && [0, 1, 2, 3].map(row => (
              <tr key={row} aria-hidden="true">{columns.map(column => (
                <td key={column}><span className="uir-document-placeholder" /></td>
              ))}</tr>
            ))}
            {result?.documents.map((doc) => (
              <tr key={doc.id}>
                <td>
                  <div className="uir-file">
                    <Icon kind="file" size={16} />
                    {['moving', 'uploading', 'deleting'].includes(doc.status) ? (
                      <Name value={doc.name} />
                    ) : (
                      <a href={doc.url} onClick={e => { if (!e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) { e.preventDefault(); openPreview(doc.url) } }}>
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
                  {(lib.owned || !['moving', 'uploading', 'deleting'].includes(doc.status)) && <ActionMenu compact label={doc.name + '的更多操作'}
                    actions={docActions(doc, lib)} />}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {result?.total === 0 && <p className="uir-empty">库内还没有文档</p>}
        {failed && !result && <p role="alert" className="uir-empty">文档列表加载失败</p>}
      </div>
      <footer className="uir-pagination">
        <span aria-live="polite">{result && `共 ${result.total} 条`}</span>
        <nav aria-label="文档列表分页">
          <Select label="每页条数" options={pageSizes} value={String(pageSize)} disabled={busy}
            onChange={value => void load({ page: 1, pageSize: Number(value) })} />
          <button type="button" aria-label="上一页" disabled={busy || page <= 1}
            onClick={() => void load({ page: page - 1, pageSize })}><Icon kind="back" size={16} /></button>
          {numbers.map((n, i) => (
            <span key={n} className="uir-page-number" data-current={n === page || undefined}>
              {i > 0 && n - numbers[i - 1] > 1 && <span aria-hidden="true">…</span>}
              <button type="button" aria-label={`第 ${n} 页`} aria-current={n === page ? 'page' : undefined}
                disabled={busy} onClick={() => void load({ page: n, pageSize })}>{n}</button>
            </span>
          ))}
          <button type="button" className="uir-page-next" aria-label="下一页" disabled={busy || page >= pages}
            onClick={() => void load({ page: page + 1, pageSize })}><Icon kind="back" size={16} /></button>
        </nav>
      </footer>
    </>
  )
}
