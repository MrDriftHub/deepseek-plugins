import { useEffect, useRef, useState } from 'react'
import { IconPlusOutlineRegular, IconSearchOutlineRegular, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { CatalogGroup } from '../../contracts/catalog.js'
import { api, denied, loadModels, message, settingsData, type SettingsData } from '../api/models-api.ts'
import { useModelFormToast } from '../components/form-toast.tsx'
import { ModelEditorDialog } from '../dialogs/ModelEditorDialog.tsx'
import { ModelsTable, type ModelRow } from '../components/ModelsTable.tsx'
import styles from './ModelsPage.module.css'

type Dialog = { kind: 'create' } | { kind: 'edit' | 'delete'; row: ModelRow }

export function ModelsPage({ canReveal }: { canReveal: boolean }) {
  const [data, setData] = useState<SettingsData>()
  const [groups, setGroups] = useState<CatalogGroup[]>()
  const [search, setSearch] = useState('')
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [dialog, setDialog] = useState<Dialog>()
  const [busy, setBusy] = useState(false)
  const [toast, notify] = useModelFormToast()
  const write = useRef<AbortController>()

  function failed(cause: unknown) {
    setDialog(undefined)
    setData(undefined)
    setGroups(undefined)
    setError(denied(cause) ? '无权管理模型' : message(cause, '模型列表加载失败'))
  }

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setError('')
    void api<SettingsData>('', undefined, signal).then(settingsData).then(current => {
      if (!signal.aborted) setData(current)
    }).catch(cause => { if (!signal.aborted) failed(cause) })
    return () => { controller.abort(); write.current?.abort() }
  }, [refresh])

  useEffect(() => {
    if (!data) return
    const controller = new AbortController()
    void loadModels(data, controller.signal).then(value => {
      if (!controller.signal.aborted) setGroups(value)
    }).catch(cause => { if (!controller.signal.aborted) failed(cause) })
    return () => controller.abort()
  }, [data])

  async function save(input: Record<string, unknown>) {
    if (!data || write.current) return
    const controller = write.current = new AbortController()
    const deleting = dialog?.kind === 'delete'
    setBusy(true)
    try {
      const result = settingsData(await api<SettingsData>('', { input, revision: data.revision }, controller.signal))
      if (controller.signal.aborted) return
      setDialog(undefined)
      setGroups(undefined)
      if (dialog?.kind === 'create') setSearch('')
      setData(result)
      notify(deleting ? '删除成功' : '保存成功', 'success')
    } catch (cause) {
      if (controller.signal.aborted) return
      if (denied(cause) || (cause instanceof Error && cause.message === 'MODEL_CONFIGURATION_CHANGED')) failed(cause)
      else notify(message(cause, deleting ? '删除失败' : '保存失败'))
    } finally {
      write.current = undefined
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  function close() { if (!write.current) setDialog(undefined) }
  return <section className={styles.page} data-models-page="">
    {toast}
    <header className={styles.header}>
      <h1>模型</h1>
      <div className={styles.search}>
        <IconSearchOutlineRegular size={16} />
        <input type="search" placeholder="搜索模型名称、供应商或地址" aria-label="搜索模型" value={search}
          onChange={event => setSearch(event.target.value)} />
      </div>
      <button type="button" className={styles.primary} disabled={!groups}
        onClick={() => setDialog({ kind: 'create' })}><IconPlusOutlineRegular size={15} />创建</button>
    </header>
    {error ? <div className={styles.empty} role="alert">{error}
      <button type="button" className={styles.secondary} onClick={() => setRefresh(n => n + 1)}>刷新</button>
    </div> : groups ? <ModelsTable key={search} groups={groups} search={search}
      edit={row => setDialog({ kind: 'edit', row })} remove={row => setDialog({ kind: 'delete', row })} />
      : <p role="status" className={styles.empty}>正在加载模型…</p>}
    {dialog?.kind === 'delete' && <Modal open title="删除模型" closeLabel="关闭" onClose={close}
      description={`确定删除「${dialog.row.supplier}」中的模型「${dialog.row.name}」吗？使用该模型的会话需重新选择模型。`}
      footer={<>
        <button type="button" data-modal-autofocus className={styles.secondary} disabled={busy} onClick={close}>取消</button>
        <button type="button" className={styles.danger} disabled={busy}
          onClick={() => void save({ removeModel: { provider: dialog.row.provider, id: dialog.row.id } })}>删除</button>
      </>} />}
    {dialog && dialog.kind !== 'delete' && data && groups && <ModelEditorDialog data={data} canReveal={canReveal}
      groups={groups} row={dialog.kind === 'edit' ? dialog.row : undefined} busy={busy} onClose={close}
      onSave={save} onDenied={failed} />}
  </section>
}
