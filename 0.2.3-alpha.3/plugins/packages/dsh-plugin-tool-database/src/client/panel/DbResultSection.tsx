import { useEffect, useId, useState } from 'react'
import type { CSSProperties } from 'react'
import { SegmentedTabs, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import { api, type QueryResult } from '../api.js'
import { DbChart } from '../charts/DbChart.js'
import { InspectionDialog, PreviewCell, usePreviewCopyNotice } from '../components/InspectionDialog.js'

type ResultTab = 'fields' | 'table' | 'chart'
type ResultState =
  | { status: 'loading'; showSkeleton: boolean }
  | { status: 'ready'; result: QueryResult }
  | { status: 'error'; forbidden: boolean }

interface DbResultSectionProps {
  connectionId: string
  table: string
  initialTab: 'fields' | 'table'
  onClose: () => void
}

const FIELD_LABELS: Readonly<Record<string, string>> = {
  column_name: '字段名',
  data_type: '类型',
  is_nullable: '允许空',
  column_default: '默认值',
  column_comment: '注释',
}

const FIELD_COLUMN_STYLES: Readonly<Record<string, string>> = {
  column_name: 'dshDbFieldNameColumn',
  data_type: 'dshDbFieldTypeColumn',
  column_comment: 'dshDbFieldCommentColumn',
}

function useResult(
  request: typeof api.describe,
  connectionId: string,
  table: string,
  requested: boolean,
): ResultState {
  const [state, setState] = useState<ResultState>({ status: 'loading', showSkeleton: false })
  useEffect(() => {
    if (!requested) return
    const controller = new AbortController()
    const { signal } = controller
    const timer = window.setTimeout(() => setState({ status: 'loading', showSkeleton: true }), 150)

    void request(connectionId, table, signal).then(
      result => {
        if (!signal.aborted) setState({ status: 'ready', result })
      },
      error => {
        if (signal.aborted) return
        const message = error instanceof Error ? error.message : ''
        setState({
          status: 'error',
          forbidden: /表未放行|权限不足|拒绝访问|permission denied|access denied|^HTTP 403$/i.test(message),
        })
      },
    ).finally(() => window.clearTimeout(timer))

    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [request, connectionId, table, requested])
  return state
}

function ResultCell({ value }: { value: string | null }) {
  if (value === null) return <span className="dshDbInspectionNull">NULL</span>
  if (!value) return value
  return <Tooltip label={value} side="bottom" portal openOnClick onlyWhenClipped={!value.includes('\n')} maxWidth={560}>
    <button type="button" className="dshDbInspectionValue"><span>{value}</span></button>
  </Tooltip>
}

function ResultTable({ result, fields }: { result: QueryResult; fields: boolean }) {
  const { reportCopy, notice } = usePreviewCopyNotice()
  const label = fields ? '字段列表' : '数据预览'
  const gridWidth = fields ? undefined : ({ '--dsh-db-preview-columns': result.columns.length } as CSSProperties)

  return <>
    <div className={fields ? 'dshDbInspectionScroll' : 'dshDbInspectionScroll dshDbDataGridScroll'}
      role="region" aria-label={label} tabIndex={0}>
      <table className={`dshDbInspectionTable ${fields ? 'dshDbInspectionFieldTable' : 'dshDbDataGrid'}`} style={gridWidth} aria-label={label}>
        {fields && <colgroup>{result.columns.map((column, index) =>
          <col key={index} className={FIELD_COLUMN_STYLES[column]} />,
        )}</colgroup>}
        <thead><tr>{result.columns.map((column, index) =>
          <th key={index} scope="col" title={fields ? undefined : column}>{fields ? FIELD_LABELS[column] ?? column : column}</th>,
        )}</tr></thead>
        <tbody>{result.rows.map((row, rowIndex) => <tr key={rowIndex}>
          {result.columns.map((column, columnIndex) => {
            const value = row[columnIndex] ?? null
            const comment = fields && column === 'column_comment'
            return <td key={columnIndex} className={comment ? 'dshDbFieldCommentCell' : undefined}>
              {fields && !comment ? <ResultCell value={value} /> : <PreviewCell value={value} onCopy={reportCopy} />}
            </td>
          })}
        </tr>)}</tbody>
      </table>
    </div>
    {notice}
  </>
}

function ResultContents({ state, tab, table }: { state: ResultState; tab: ResultTab; table: string }) {
  if (state.status === 'loading') {
    const dataGrid = tab === 'table'
    return <div className={dataGrid ? 'dshDbInspectionPlaceholder dshDbDataGridPlaceholder' : 'dshDbInspectionPlaceholder'} aria-hidden="true">
      {state.showSkeleton && <div className="dshDbInspectionSkeleton">
        {Array.from({ length: dataGrid ? 11 : 5 }, (_, row) => <div key={row}><span /><span /><span /></div>)}
      </div>}
    </div>
  }
  const fields = tab === 'fields'
  if (state.status === 'error') {
    const message = state.forbidden
      ? '没有权限查看该表'
      : fields ? '字段加载失败' : '预览加载失败'
    return <p className="dshDbInspectionState" role="alert">{message}</p>
  }
  const { result } = state
  if (result.rows.length === 0) {
    return <p className="dshDbInspectionState">{fields ? '没有字段' : '没有可预览的数据'}</p>
  }
  return <>
    {tab === 'chart'
      ? <DbChart result={result} title={table} />
      : <ResultTable result={result} fields={fields} />}
    <p className="dshDbInspectionMeta">
      {fields ? `${result.rows.length} 个字段` : `${result.rows.length} 行`}
      {result.truncated || result.truncatedBytes ? ' · 已截断' : ''}
    </p>
  </>
}

function ResultDialog({ connectionId, table, initialTab, onClose }: DbResultSectionProps) {
  const id = useId()
  const [tab, setTab] = useState<ResultTab>(initialTab)
  const [requestedFields, setRequestedFields] = useState(initialTab === 'fields')
  const [requestedPreview, setRequestedPreview] = useState(initialTab === 'table')
  const fields = useResult(api.describe, connectionId, table, requestedFields)
  const preview = useResult(api.preview, connectionId, table, requestedPreview)
  const tabs = [
    { value: 'fields', label: '字段', id: `${id}-fields`, panelId: `${id}-fields-panel` },
    { value: 'table', label: '表格', id: `${id}-table`, panelId: `${id}-table-panel` },
    { value: 'chart', label: '图表', id: `${id}-chart`, panelId: `${id}-chart-panel` },
  ] as const

  function changeTab(next: ResultTab) {
    if (next === 'fields') setRequestedFields(true)
    else setRequestedPreview(true)
    setTab(next)
  }

  return <InspectionDialog title={table} onClose={onClose}>
    <div className="dshDbInspectionNavigation">
      <SegmentedTabs label="查看方式" className="dshDbInspectionTabs" items={tabs} value={tab} onChange={changeTab} />
    </div>
    {tabs.map(item => {
      const state = item.value === 'fields' ? fields : preview
      return <div key={item.value}
        className="dshDbInspectionPanel"
        id={item.panelId}
        role="tabpanel"
        aria-labelledby={item.id}
        aria-busy={state.status === 'loading'}
        hidden={tab !== item.value}
      >
        {tab === item.value && <ResultContents key={tab} state={state} tab={tab} table={table} />}
      </div>
    })}
  </InspectionDialog>
}

export function DbResultSection(props: DbResultSectionProps) {
  return <ResultDialog key={JSON.stringify([props.connectionId, props.table, props.initialTab])} {...props} />
}
