import { useState, type FormEvent } from 'react'
import { Api, scopeName, type Library, type Doc, type Visibility } from './api'
import { Modal } from './components'
export type DialogState =
  | { kind: 'create' }
  | { kind: 'edit' | 'delete-library'; lib: Library }
  | { kind: 'edit-doc' | 'delete-doc'; doc: Doc; lib: Library }

const labels = {
  create: ['创建知识库', '创建'],
  edit: ['编辑知识库', '保存'],
  'delete-library': ['删除知识库', '删除'],
  'edit-doc': ['编辑文档', '保存'],
  'delete-doc': ['删除文档', '删除'],
} as const

export function Dialog({
  state,
  api,
  author,
  close,
  done,
  refresh,
}: {
  state: DialogState
  api: Api
  author: string
  close: () => void
  done: (s: string) => void
  refresh: () => void
}) {
  const lib = 'lib' in state ? state.lib : undefined,
    doc = 'doc' in state ? state.doc : undefined
  const [name, setName] = useState(doc?.name || (state.kind === 'edit' ? lib?.name : '') || '')
  const [description, setDescription] = useState(state.kind === 'edit' ? lib?.description || '' : '')
  const [visibility, setVisibility] = useState<Visibility>(
    doc?.visibility || (state.kind === 'edit' ? lib?.visibility : undefined) || 'private',
  )
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const library = state.kind === 'create' || state.kind === 'edit',
    removing = state.kind.startsWith('delete')
  const [title, button] = labels[state.kind]
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (library)
        await api.call('libraries', {
          action: state.kind === 'create' ? 'create' : 'edit',
          id: lib?.id,
          name,
          description,
          visibility,
        })
      else if (removing)
        await api.call(doc ? 'documents' : 'libraries', { action: 'delete', id: doc?.id || lib?.id })
      else if (doc) {
        if (name !== doc.name) await api.call('documents', { action: 'rename', id: doc.id, name })
        if (visibility !== doc.visibility)
          await api.call('documents', { action: 'visibility', id: doc.id, visibility })
      }
      done(button + '成功')
    } catch (e) {
      setError((e as Error).message)
      if (removing) refresh()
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
        {removing ? (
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
          <button type="submit" disabled={busy} className="uir-primary" data-danger={removing || undefined}>
            {busy ? (removing ? '删除中…' : '处理中…') : button}
          </button>
        </footer>
      </form>
    </Modal>
  )
}
