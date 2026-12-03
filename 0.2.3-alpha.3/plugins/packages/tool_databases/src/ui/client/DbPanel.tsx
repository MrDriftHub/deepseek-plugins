import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Button, IconWarningOutlineRegular, SegmentedTabs, Switch, Toast } from '@deepseek-ai/dsh-client-ui-primitives'
import { api, type ConnectionConfig, type PromptSettings } from './api.js'
import { ConnectionLanding } from './ConnectionLanding.js'
import { DbHeader } from './DbHeader.js'
import { DbResultSection } from './DbResultSection.js'
import { DbToast } from './DbToast.js'
import { connectionEndpoint, connectionName, createConnectionId } from './DbPanelParts.js'
import { ConfirmDialog, ConnectionDialog, PromptDialog } from './DbDialogs.js'
import { TableCatalogSection } from './TableCatalogSection.js'
import { FunctionCatalogSection } from './FunctionCatalogSection.js'
import { functionItems, tableItems, useCatalog } from './useCatalog.js'

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

type Feedback = { tone: 'ok' | 'error'; text: string }
const detailLabels = [
  ['tables', '表与视图'],
  ['functions', '函数与存储过程'],
  ['settings', '连接设置'],
] as const
type DetailTab = typeof detailLabels[number][0]

export function DbPanel() {
  const [connections, setConnections] = useState<ConnectionConfig[]>([])
  const [connectionStatus, setConnectionStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [view, setView] = useState<'connections' | 'detail'>('connections')
  const [selectedId, setSelectedId] = useState('')
  const [editing, setEditing] = useState<ConnectionConfig | null>(null)
  const [isNew, setIsNew] = useState(false)
  const [detailTab, setDetailTab] = useState<DetailTab>('tables')
  const [inspected, setInspected] = useState<{ table: string; initialTab: 'fields' | 'table' } | null>(null)
  const [busy, setBusy] = useState('')
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const [connectionFeedback, setConnectionFeedback] = useState<Feedback | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<ConnectionConfig | null>(null)
  const [promptDraft, setPromptDraft] = useState<PromptSettings>({ glossary: '', rules: '' })
  const [promptOpen, setPromptOpen] = useState(false)
  const active = useRef<AbortController | null>(null)
  const contentRef = useRef<HTMLElement | null>(null)
  const backRef = useRef<HTMLButtonElement>(null)
  const generation = useRef(0)
  const detailId = useId()
  const tabScroll = useRef<Record<DetailTab, number>>({ tables: 0, functions: 0, settings: 0 })
  const selected = connections.find(c => c.id === selectedId)
  const detail = view === 'detail' ? selected : undefined
  const tables = useCatalog(detail?.id ?? '', api.schema, tableItems)
  const functions = useCatalog(detail?.id ?? '', api.functions, functionItems)
  const tableState = tables.state
  const functionState = functions.state
  const detailTabs = detailLabels.map(([value, label]) => ({ value, label, id: `${detailId}-${value}`, panelId: `${detailId}-${value}-panel` }))
  const [firstTab, ...otherTabs] = detailTabs

  const previousConnection = editing && !isNew ? connections.find(connection => connection.id === editing.id) : undefined
  const targetChanged = Boolean(previousConnection && editing && (
    previousConnection.host !== editing.host?.trim() || (previousConnection.port ?? 5432) !== editing.port
    || previousConnection.user !== editing.user?.trim() || previousConnection.database !== editing.database?.trim()
  ))

  async function reload(preferred?: string, signal?: AbortSignal) {
    const res = await api.listConnections(signal)
    if (signal?.aborted) return
    setConnections(res.connections)
    setConnectionStatus('ready')
    setSelectedId(prev => {
      const wanted = preferred ?? prev
      return wanted !== '' && res.connections.some(connection => connection.id === wanted) ? wanted : ''
    })
  }
  useEffect(() => {
    const controller = new AbortController()
    void reload(undefined, controller.signal).catch(() => { if (!controller.signal.aborted) setConnectionStatus('error') })
    return () => { controller.abort(); active.current?.abort(); generation.current++ }
  }, [])

  useEffect(() => {
    if (tableState?.status === 'error' && tableState.items !== null) setConnectionFeedback({ tone: 'error', text: '刷新表与视图失败' })
    if (tableState?.truncated) setConnectionFeedback({ tone: 'error', text: '表与视图目录仅显示部分结果' })
  }, [tableState])

  useEffect(() => {
    if (functionState?.status === 'error' && functionState.items !== null) setConnectionFeedback({ tone: 'error', text: '刷新函数目录失败' })
    if (functionState?.truncated) setConnectionFeedback({ tone: 'error', text: '函数目录仅显示部分结果' })
  }, [functionState])

  // 提示词是全局设置，与选中哪条连接无关，挂载时读一次
  useEffect(() => {
    const controller = new AbortController()
    void api.getPrompt(controller.signal)
      .then(res => { if (!controller.signal.aborted) setPromptDraft(res.prompt) })
      .catch(error => {
        if (!controller.signal.aborted) setFeedback({ tone: 'error', text: error instanceof Error ? error.message : String(error) })
      })
    return () => controller.abort()
  }, [])

  async function savePrompt(): Promise<boolean> {
    const ok = await run('保存提示词', async () => {
      const res = await api.savePrompt(promptDraft)
      setPromptDraft(res.prompt)
      setFeedback({ tone: 'ok', text: '提示词已保存，下一轮对话生效' })
    })
    if (ok) setPromptOpen(false)
    return ok
  }

  function createConnection() {
    setEditing({ id: createConnectionId(), host: 'localhost', port: 5432, user: '', database: '', enabled: true })
    setIsNew(true)
    setFeedback(null)
    setConnectionFeedback(null)
  }
  function editConnection(connection: ConnectionConfig) {
    setEditing({ ...connection, port: connection.port ?? 5432 })
    setIsNew(false)
    setFeedback(null)
    setConnectionFeedback(null)
  }
  function openConnection(id: string) {
    tabScroll.current = { tables: 0, functions: 0, settings: 0 }
    setDetailTab('tables')
    setSelectedId(id)
    setView('detail')
    setFeedback(null)
    setConnectionFeedback(null)
  }
  function backToConnections() {
    setInspected(null)
    setView('connections')
  }
  function switchDetailTab(tab: DetailTab) {
    tabScroll.current[detailTab] = contentRef.current?.scrollTop ?? 0
    setDetailTab(tab)
  }
  async function run(label: string, task: (signal: AbortSignal) => Promise<void>, connectionError?: string): Promise<boolean> {
    if (active.current) return false
    const controller = new AbortController(), current = generation.current
    active.current = controller; setBusy(label); setFeedback(null)
    if (connectionError !== undefined) setConnectionFeedback(null)
    try { await task(controller.signal); return !controller.signal.aborted }
    catch (error) {
      if (!controller.signal.aborted && generation.current === current) {
        if (connectionError === undefined) setFeedback({ tone: 'error', text: errorText(error) })
        else setConnectionFeedback({ tone: 'error', text: connectionError })
      }
      return false
    }
    finally { if (active.current === controller) active.current = null; if (generation.current === current) setBusy('') }
  }

  function test(conn: ConnectionConfig, inDialog = false) {
    const canReusePassword = conn.hasPassword && (!inDialog || !targetChanged)
    const payload = conn.password === undefined && !canReusePassword ? { ...conn, password: '' } : conn
    void run('测试连接', async signal => {
      await api.testConnection(payload, signal)
      if (!signal.aborted) setConnectionFeedback({ tone: 'ok', text: '测试成功' })
    }, '测试失败')
  }
  function save() {
    if (!editing) return
    const payload = targetChanged && !editing.hasPassword && editing.password === undefined
      ? { ...editing, password: '' } : editing
    void run('保存连接', async signal => {
      await api.saveConnection(payload, isNew)
      if (signal.aborted) return
      setEditing(null)
      try { await reload(payload.id, signal) }
      catch {
        if (!signal.aborted) setConnectionFeedback({ tone: 'error', text: '连接已保存，列表刷新失败' })
        return
      }
      if (!signal.aborted) {
        if (isNew || view !== 'detail') openConnection(payload.id)
        else { tables.refresh(); functions.refresh() }
        setConnectionFeedback({ tone: 'ok', text: '保存成功' })
      }
    }, '保存失败')
  }
  function removeConnection(connection: ConnectionConfig) {
    void run('删除连接', async signal => {
      await api.deleteConnection(connection.id)
      if (signal.aborted) return
      setDeleteTarget(null)
      await reload(undefined, signal)
      if (!signal.aborted) {
        setView('connections')
        setFeedback({ tone: 'ok', text: `连接 ${connectionName(connection)} 已删除` })
      }
    })
  }

  function saveScope(scope: string[]): Promise<boolean> {
    if (!detail) return Promise.resolve(false)
    const id = detail.id
    return run('保存模型范围', async signal => {
      const { tables } = await api.saveScope(id, scope, signal)
      if (signal.aborted) return
      setConnections(current => current.map(connection => connection.id === id ? { ...connection, tables } : connection))
      setConnectionFeedback({ tone: 'ok', text: '保存成功' })
    }, '保存失败')
  }

  function toggleConnectionEnabled(conn: ConnectionConfig, nextEnabled: boolean) {
    void run(nextEnabled ? '启用连接' : '禁用连接', async signal => {
      await api.saveConnection({ ...conn, enabled: nextEnabled })
      await reload(conn.id, signal)
      setConnectionFeedback({ tone: 'ok', text: nextEnabled ? '启用成功' : '禁用成功' })
    }, nextEnabled ? '启用失败' : '禁用失败')
  }
  useLayoutEffect(() => {
    contentRef.current?.scrollTo({ top: view === 'detail' ? tabScroll.current[detailTab] : 0 })
  }, [view, detailTab])
  useEffect(() => {
    if (view === 'detail') backRef.current?.focus()
  }, [view])

  useEffect(() => {
    if (view !== 'detail') return
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== 'Escape' || inspected !== null || editing !== null || promptOpen || deleteTarget !== null) return
      backToConnections()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [view, inspected, editing, promptOpen, deleteTarget])
  useEffect(() => {
    if (feedback === null || editing !== null || promptOpen || deleteTarget !== null) return
    const timer = window.setTimeout(() => setFeedback(null), feedback.tone === 'error' ? 6000 : 3500)
    return () => window.clearTimeout(timer)
  }, [feedback, editing, promptOpen, deleteTarget])

  return <div className={detail ? 'dshDbPage dsp-page' : 'dshDbPage dsp-page dshDbLandingPage'}>
    <DbHeader
      detailName={detail ? detail.database || connectionName(detail) : null}
      busy={busy}
      refreshDisabled={connectionStatus === 'loading'}
      backRef={backRef}
      onBack={backToConnections}
      onCreate={createConnection}
      onPrompt={() => { setPromptOpen(true); setFeedback(null) }}
      onRefresh={() => { void run('刷新连接', signal => reload(undefined, signal), '刷新连接失败') }}
    />
    {detail && <SegmentedTabs items={[firstTab, ...otherTabs]} value={detailTab} onChange={switchDetailTab}
      label="连接详情" className="dshDbLineTabs dshDbDetailTabs" />}
    <main ref={contentRef} className={`dshDbMain dsp-content ${detail ? 'dshDbDetailMain' : 'dshDbLandingMain'}`}>
      {detail ? <>
          <div hidden={detailTab !== 'tables'} id={`${detailId}-tables-panel`} role="tabpanel" aria-labelledby={`${detailId}-tables`}>
            <TableCatalogSection key={detail.id} selected={detail} tables={tableState?.items ?? []}
              loaded={tableState?.items != null} error={tableState?.status === 'error'} loading={!tableState || tableState.status === 'loading'}
              busy={busy} onBrowse={tables.refresh} onSaveScope={saveScope}
              onInspect={(table, preview) => setInspected({ table, initialTab: preview ? 'table' : 'fields' })} />
          </div>
          <div hidden={detailTab !== 'functions'} id={`${detailId}-functions-panel`} role="tabpanel" aria-labelledby={`${detailId}-functions`}>
            <FunctionCatalogSection key={detail.id} functions={functionState?.items ?? []}
              loaded={functionState?.items != null} loading={!functionState || functionState.status === 'loading'}
              error={functionState?.status === 'error'} busy={busy} onRefresh={functions.refresh} />
          </div>
          <div hidden={detailTab !== 'settings'} id={`${detailId}-settings-panel`} role="tabpanel" aria-labelledby={`${detailId}-settings`}>
            <section className="dshDbConnectionSettings" aria-labelledby={`${detailId}-connection-info`}>
              <div className="dshDbSettingsHeading">
                <h2 id={`${detailId}-connection-info`}>连接信息</h2>
                <div className="dshDbConnectionSettingActions">
                  <Button variant="outline" className="dshDbSettingsTest" disabled={!!busy} onClick={() => test(detail)}>
                    {busy === '测试连接' ? '测试中…' : '测试'}
                  </Button>
                  <Button variant="primary" disabled={!!busy} onClick={() => editConnection(detail)}>编辑</Button>
                </div>
              </div>
              <dl>
                <div><dt>主机</dt><dd>{detail.host ?? 'localhost'}</dd></div>
                <div><dt>端口</dt><dd>{detail.port ?? 5432}</dd></div>
                <div><dt>用户名</dt><dd>{detail.user}</dd></div>
                <div><dt>数据库名</dt><dd>{detail.database}</dd></div>
              </dl>
              <div className="dshDbSettingsRow dshDbSettingsAccess">
                <span>允许模型使用此连接</span>
                <Switch label="允许模型使用此连接" checked={detail.enabled !== false} disabled={!!busy}
                  onChange={enabled => toggleConnectionEnabled(detail, enabled)} />
              </div>
              <div className="dshDbSettingsRow dshDbSettingsRemoval">
                <span>删除连接</span>
                <Button variant="outline" className="dshDbSettingsDelete" disabled={!!busy}
                  onClick={() => { setFeedback(null); setDeleteTarget(detail) }}>删除</Button>
              </div>
            </section>
          </div>
        </> : <ConnectionLanding
          connections={connections}
          status={connectionStatus}
          selectedId={selectedId}
          busy={busy}
          onOpen={openConnection}
          onTest={test}
          onEdit={editConnection}
          onDelete={connection => { setFeedback(null); setDeleteTarget(connection) }}
        />}
    </main>

    {detail && inspected && <DbResultSection key={`${detail.id}:${inspected.table}`}
      connectionId={detail.id} table={inspected.table} initialTab={inspected.initialTab} onClose={() => setInspected(null)} />}

    {connectionFeedback && <Toast
      key={`${connectionFeedback.tone}:${connectionFeedback.text}`}
      text={connectionFeedback.text}
      tone={connectionFeedback.tone === 'ok' ? 'success' : undefined}
      icon={connectionFeedback.tone === 'error' ? <IconWarningOutlineRegular aria-hidden="true" /> : undefined}
      onDone={() => setConnectionFeedback(null)}
    />}

    {feedback && !connectionFeedback && editing === null && !promptOpen && deleteTarget === null && <DbToast
      key={`${feedback.tone}:${feedback.text}`}
      tone={feedback.tone}
      text={feedback.text}
      onClose={() => setFeedback(null)}
    />}

    <ConfirmDialog
      open={deleteTarget !== null}
      title="删除连接"
      description={deleteTarget === null ? '' : `删除 ${connectionName(deleteTarget)}（${connectionEndpoint(deleteTarget)}）的连接配置？此操作不可撤销。`}
      confirmLabel="删除"
      busy={busy}
      error={feedback?.tone === 'error' ? feedback.text : null}
      onCancel={() => setDeleteTarget(null)}
      onConfirm={() => { if (deleteTarget !== null) removeConnection(deleteTarget) }}
    />

    {promptOpen && <PromptDialog
      draft={promptDraft}
      busy={busy}
      error={feedback?.tone === 'error' ? feedback.text : null}
      onChange={setPromptDraft}
      onClose={() => setPromptOpen(false)}
      onSave={() => void savePrompt()}
    />}

    {editing && <ConnectionDialog
      editing={editing}
      isNew={isNew}
      busy={busy}
      targetChanged={targetChanged}
      onChange={setEditing}
      onClose={() => { setEditing(null); setConnectionFeedback(null) }}
      onTest={() => test(editing, true)}
      onSave={save}
    />}
  </div>
}
