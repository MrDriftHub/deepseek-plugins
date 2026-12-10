import { useState, type FormEvent } from 'react'
import { Api, scopeName, type Library, type Doc, type Visibility } from './api'
import { Select } from './Select'
import { Modal } from './components'
export type DialogState =
  | { kind: 'create' }
  | { kind: 'edit' | 'delete-library' | 'upload' | 'rebuild'; lib: Library }
  | { kind: 'edit-doc' | 'delete-doc'; doc: Doc; lib: Library }
export function Dialog({
  state,
  api,
  author,
  close,
  done,
}: {
  state: DialogState
  api: Api
  author: string
  close: () => void
  done: (s: string) => void
}) {
  const lib = 'lib' in state ? state.lib : undefined,
    doc = 'doc' in state ? state.doc : undefined
  const [name, setName] = useState(doc?.name || (state.kind === 'edit' ? lib?.name : '') || '')
  const [description, setDescription] = useState(state.kind === 'edit' ? lib?.description || '' : '')
  const [visibility, setVisibility] = useState<Visibility>(
    doc?.visibility || (state.kind === 'edit' ? lib?.visibility : undefined) || 'private',
  )
  const [files, setFiles] = useState<File[]>([]),
    [source, setSource] = useState('local'),
    [path, setPath] = useState('')
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const library = state.kind === 'create' || state.kind === 'edit',
    rebuilding = state.kind === 'rebuild',
    upload = state.kind === 'upload',
    removing = state.kind.startsWith('delete')
  const title = rebuilding
    ? '重建知识库索引'
    : library
      ? state.kind === 'create'
        ? '创建知识库'
        : '编辑知识库'
      : upload
        ? '上传文档'
        : removing
          ? doc
            ? '删除文档'
            : '删除知识库'
          : '编辑文档'
  const button = rebuilding
    ? '重建'
    : removing
      ? '删除'
      : upload
        ? '上传'
        : state.kind === 'create'
          ? '创建'
          : '保存'
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (rebuilding && lib) await api.call('libraries/' + lib.id + '/rebuild', {})
      else if (library)
        await api.call('libraries', {
          action: state.kind === 'create' ? 'create' : 'edit',
          id: lib?.id,
          name,
          description,
          visibility,
        })
      else if (removing)
        await api.call(doc ? 'documents' : 'libraries', { action: 'delete', id: doc?.id || lib?.id })
      else if (upload && lib) {
        if (source === 'workspace') await api.call('workspace', { libraryId: lib.id, path, visibility })
        else {
          if (!files.length || files.some((f) => f.size === 0 || f.size > 8 * 1024 * 1024))
            throw new Error('请选择 1 字节至 8 MiB 的文档')
          let remaining = [...files]
          for (const file of files) {
            const params = new URLSearchParams({ library: lib.id, visibility, name: file.name })
            await api.call('upload?' + params, undefined, file)
            remaining = remaining.slice(1)
            setFiles(remaining)
          }
        }
      } else if (doc) {
        if (name !== doc.name) await api.call('documents', { action: 'rename', id: doc.id, name })
        if (visibility !== doc.visibility)
          await api.call('documents', { action: 'visibility', id: doc.id, visibility })
      }
      done(rebuilding ? '已提交重建' : upload ? '已提交索引' : button + '成功')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      title={title}
      close={() => {
        if (!busy) close()
      }}
    >
      <form onSubmit={submit}>
        {rebuilding ? (
          <p>按当前分块设置重新处理「{lib?.name}」的文档。每篇文档重建完成后切换到新索引。</p>
        ) : removing ? (
          <p>确认删除「{doc?.name || lib?.name}」？</p>
        ) : (
          <>
            {(library || doc) && (
              <label>
                名称
                <input
                  required
                  autoFocus
                  maxLength={doc ? 180 : 100}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
            )}
            {library && (
              <label>
                简介
                <textarea
                  required
                  maxLength={1000}
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </label>
            )}
            {upload && (
              <>
                <label>
                  文件来源
                  <Select
                    label="文件来源"
                    value={source}
                    onChange={setSource}
                    disabled={busy}
                    options={[
                      { id: 'local', name: '本机文件' },
                      { id: 'workspace', name: '当前工作区' },
                    ]}
                  />
                </label>
                {source === 'local' ? (
                  <label>
                    选择文档
                    <input
                      type="file"
                      multiple
                      required
                      accept=".pdf,.docx,.md,.txt"
                      onChange={(e) => setFiles(Array.from(e.target.files || []))}
                    />
                    <small>
                      {files.length
                        ? files.map((f) => f.name).join('、')
                        : 'PDF、DOCX、Markdown、TXT · 单文件最多 8 MiB'}
                    </small>
                  </label>
                ) : (
                  <label>
                    工作区相对路径
                    <input
                      required
                      value={path}
                      placeholder="资料/归档指引.pdf"
                      onChange={(e) => setPath(e.target.value)}
                    />
                  </label>
                )}
              </>
            )}
            {library && (
              <label>
                作者
                <input value={lib?.author || author} readOnly />
              </label>
            )}
            <fieldset>
              <legend>可见范围</legend>
              {(['public', 'private'] as const).map((v) => (
                <label className="uir-radio" key={v}>
                  <input
                    type="radio"
                    name="visibility"
                    checked={visibility === v}
                    disabled={!library && lib?.visibility === 'private' && v === 'public'}
                    onChange={() => setVisibility(v)}
                  />
                  {scopeName(v)}
                </label>
              ))}
            </fieldset>
          </>
        )}
        {error && (
          <p className="uir-error" role="alert">
            {error}
          </p>
        )}
        <footer>
          <button type="button" disabled={busy} onClick={close}>
            取消
          </button>
          <button type="submit" disabled={busy} className="uir-primary">
            {busy ? '处理中…' : button}
          </button>
        </footer>
      </form>
    </Modal>
  )
}
