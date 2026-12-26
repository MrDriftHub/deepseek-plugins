import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Api, scopeName, type ImportJob, type ImportSnapshot, type Library } from '../transport/api'
import { Icon, Modal, Name } from '../components/components'
import { QueueActions, type UploadAction } from './QueueActions'
import { FieldTitle } from '../components/FieldTitle'
import { Select } from '../components/Select'
import {
  archiveSuffixes, documentTypes, MiB, ARCHIVE_ENTRY_LIMIT, ARCHIVE_EXPANDED_LIMIT, SELECTION_LIMIT, unsupportedFormat, uploadKind, uploadLimit,
} from '../../server/imports/formats.js'

const accept = [...Object.keys(documentTypes).map((extension) => '.' + extension), ...archiveSuffixes].join(',')
const formats = Object.keys(documentTypes).join('、').toUpperCase() + ' · ZIP、RAR、7z、TAR 等'
const limits = '文档 8 MiB，压缩包 32 MiB'
const details = `${formats}。单份上限 ${limits}，压缩包解压后最多 ${ARCHIVE_ENTRY_LIMIT} 项 / ${ARCHIVE_EXPANDED_LIMIT / MiB} MiB。`
const empty: ImportSnapshot = { count: 0, jobs: [], events: [], cursor: 0 }
type Notify = (text: string, ok?: boolean) => void
type Queued = (cursor: number) => void

// getRandomValues also works when an on-prem Web endpoint uses HTTP.
function uploadId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const id = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return [id.slice(0, 8), id.slice(8, 12), id.slice(12, 16), id.slice(16, 20), id.slice(20)].join('-')
}

export function UploadDialog({ lib, api, notify, toast, close, queued }: {
  lib: Library
  api: Api
  notify: Notify
  toast: ReactNode
  close: () => void
  queued: Queued
}) {
  const [selection, setSelection] = useState<{ id: string; file: File }[]>([])
  const [source, setSource] = useState('local')
  const [path, setPath] = useState('')
  const [workspaceId, setWorkspaceId] = useState(uploadId)
  const [progress, setProgress] = useState('')
  const picker = useRef<HTMLInputElement>(null)
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])
  const busy = !!progress
  const count = selection.length
  const names = selection.map(({ file }) => file.name)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (request.current) return
    const transfer = new AbortController()
    request.current = transfer
    setProgress('上传中…')
    try {
      if (source === 'workspace') {
        const result = await api.call<{ id: string; cursor: number }>(
          'imports/workspace', { id: workspaceId, libraryId: lib.id, path, visibility: lib.visibility }, undefined, transfer.signal,
        )
        if (transfer.signal.aborted) return
        queued(result.cursor)
        notify('已加入上传队列')
        close()
        return
      }
      const failed: typeof selection = []
      let failure = ''
      for (const [index, item] of selection.entries()) {
        if (transfer.signal.aborted) return
        setProgress(count > 1 ? `上传中 ${index + 1}/${count}` : '上传中…')
        try {
          const kind = uploadKind(item.file.name)
          if (!kind) throw new Error(unsupportedFormat(item.file.name))
          const limit = uploadLimit(kind)
          if (!item.file.size) throw new Error('文件为空')
          if (item.file.size > limit) throw new Error(`文件大小超过 ${limit / MiB} MiB`)
          const args = new URLSearchParams({ libraryId: lib.id, visibility: lib.visibility, name: item.file.name, id: item.id })
          const result = await api.call<{ id: string; cursor: number }>('imports?' + args, undefined, item.file, transfer.signal)
          if (!transfer.signal.aborted) queued(result.cursor)
        } catch (e) {
          failed.push(item)
          failure = (e as Error).message
        }
      }
      if (transfer.signal.aborted) return
      setSelection(failed)
      if (failed.length) {
        notify(failed.length === 1 ? `上传失败，${failure}` : `${failed.length} 项上传失败，${failure}`, false)
      } else {
        notify(count > 1 ? `${count} 项已加入上传队列` : '已加入上传队列')
        close()
      }
    } catch (e) {
      if (!transfer.signal.aborted) notify(`上传失败，${(e as Error).message}`, false)
    } finally {
      request.current = null
      if (!transfer.signal.aborted) setProgress('')
    }
  }

  function cancel() {
    request.current?.abort()
    close()
  }

  return (
    <Modal title="上传文档" close={cancel}>
      <form onSubmit={submit}>
        <label>
          文件来源
          <Select label="文件来源" value={source} onChange={setSource} disabled={busy}
            options={[{ id: 'local', name: '本机文件' }, { id: 'workspace', name: '当前工作区' }]} />
        </label>
        {source === 'local' ? (
          <div className="uir-file-field">
            <label htmlFor="uir-pick">选择文档</label>
            <button
              id="uir-pick" type="button" className="uir-file-picker" aria-label="选择文档"
              aria-describedby="uir-file-selection" title={count ? names.join('、') : details}
              disabled={busy} onClick={() => picker.current?.click()}
            >
              <Icon kind="file" size={16} />
              <span id="uir-file-selection" aria-live="polite" className={count ? 'uir-file-value' : 'uir-file-hint'}>
                {count ? (count === 1 ? names[0] : `已选 ${count} 项`) : <>{formats}<small>{limits}</small></>}
              </span>
            </button>
            <input ref={picker} type="file" multiple hidden accept={accept} onChange={(event) => {
              const selected = Array.from(event.currentTarget.files || [])
              event.currentTarget.value = ''
              if (selected.length > SELECTION_LIMIT) notify(`单次最多选择 ${SELECTION_LIMIT} 项`, false)
              else if (selected.length) setSelection(selected.map((file) => ({ file, id: uploadId() })))
            }} />
          </div>
        ) : (
          <label>
            工作区相对路径
            <input required value={path} placeholder="资料/归档.7z" disabled={busy} onChange={(event) => {
              setPath(event.target.value)
              setWorkspaceId(uploadId())
            }} />
          </label>
        )}
        <label>
          可见范围
          <input readOnly value={scopeName(lib.visibility) + '（跟随知识库）'} />
        </label>
        <footer className="uir-upload-footer">
          <button type="button" onClick={cancel}>取消</button>
          <button type="submit" className="uir-primary" disabled={busy || (source === 'local' ? !count : !path.trim())}>
            {progress || '上传'}
          </button>
        </footer>
      </form>
      {toast}
    </Modal>
  )
}

function stateText(job: ImportJob) {
  if (job.status === 'failed') return job.attempts > 1 ? '重试失败' : '失败'
  if (job.status === 'queued') return '等待中'
  if (job.phase === 'indexing') return '索引中'
  return job.kind === 'archive' ? '解压中' : '入库中'
}

export function useImportQueue(api: Api, libraryId: string, notify: Notify, refreshDocs: () => void) {
  const tracking = useMemo<{ cursor?: number; active: boolean }>(() => ({ active: false }), [api, libraryId])
  const [snapshot, setSnapshot] = useState<{ tracking: typeof tracking; value: ImportSnapshot }>()
  const [revision, setRevision] = useState(0)
  const refresh = () => setRevision((value) => value + 1)

  useEffect(() => {
    if (!libraryId) return
    let disposed = false, timer: ReturnType<typeof setTimeout>
    async function poll() {
      if (document.hidden || disposed) return
      let wait = 4500
      try {
        const baseline = tracking.cursor === undefined
        const after = baseline ? '' : '&after=' + tracking.cursor
        const value = await api.call<ImportSnapshot>('imports?library=' + encodeURIComponent(libraryId) + after)
        if (disposed || (baseline && tracking.cursor !== undefined)) return
        tracking.cursor = value.cursor
        const wasActive = tracking.active
        tracking.active = value.jobs.some(job => job.status === 'queued' || job.status === 'processing')
        wait = 1000
        setSnapshot({ tracking, value })
        const succeeded = value.events.filter((event) => event.status === 'finished').length
        const failed = value.events.length - succeeded
        // The first document request may have preceded this first queue snapshot.
        if (baseline || succeeded || (wasActive && !tracking.active)) refreshDocs()
        if (succeeded && failed) notify(succeeded + ' 份入库成功，' + failed + ' 份入库失败', false)
        else if (failed) notify(failed === 1 ? '入库失败' : failed + ' 份入库失败', false)
        else if (succeeded) notify(succeeded === 1 ? '入库成功' : succeeded + ' 份入库成功')
      } catch {
        // Resume from the last received outcome after temporary disconnects.
      } finally {
        if (!disposed && tracking.active && !document.hidden) timer = setTimeout(poll, wait)
      }
    }
    void poll()
    function visibilityChanged() {
      clearTimeout(timer)
      if (!document.hidden) refresh()
    }
    document.addEventListener('visibilitychange', visibilityChanged)
    return () => {
      disposed = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', visibilityChanged)
    }
  }, [api, libraryId, tracking, notify, refreshDocs, revision])

  return {
    queue: snapshot?.tracking === tracking ? snapshot.value : empty,
    refresh,
    queued(cursor: number) {
      tracking.active = true
      tracking.cursor ??= cursor
      refresh()
    },
  }
}

export function QueueDialog({ queue, api, notify, toast, close, refreshed, queued }: {
  queue: ImportSnapshot; api: Api; notify: Notify; toast: ReactNode; close: () => void
  refreshed: () => void; queued: Queued
}) {
  const [busy, setBusy] = useState(false)
  async function action(job: ImportJob, action: UploadAction) {
    setBusy(true)
    try {
      const result = await api.call<{ cursor: number }>('imports/actions', { id: job.id, action })
      if (action === 'remove') notify('移除成功')
      if (action === 'retry') { queued(result.cursor); notify('已加入上传队列') }
    } catch (e) {
      notify((e as Error).message, false)
    } finally {
      refreshed()
      setBusy(false)
    }
  }
  return <Modal title="上传队列" detail={queue.jobs.length + ' 个文件'} className="uir-queue-dialog" close={close}>
    {toast}
    <div className="uir-queue-scroll" tabIndex={0} role="region" aria-label="队列文件">
      <table className="uir-queue-table">
        <colgroup><col className="uir-q-name" /><col className="uir-q-source" /><col className="uir-q-status" /><col className="uir-q-action" /></colgroup>
        <thead><tr><th>文件名</th><th>来源</th><th>状态</th><th>操作</th></tr></thead>
        <tbody>{queue.jobs.map((job) => <tr key={job.id}>
          <td><div className="uir-queue-name"><Icon kind="file" size={16} /><Name value={job.name} /></div></td>
          <td className="uir-queue-source" title={job.source}>{job.source}</td>
          <td>
            <FieldTitle hint={job.status === 'failed' ? job.message : undefined} text={<>
              <span className="uir-queue-status" data-status={job.status}>{stateText(job)}</span>
              {job.status === 'failed' && job.message && <small className="uir-queue-reason">{job.message}</small>}
            </>} />
          </td>
          <td><QueueActions job={job} busy={busy} run={(value) => void action(job, value)} /></td>
        </tr>)}</tbody>
      </table>
      {!queue.jobs.length && <p className="uir-queue-empty">暂无上传任务</p>}
    </div>
  </Modal>
}
