import { useEffect, useId, useRef, useState } from 'react'
import { Button, IconSearchOutlineRegular, Input, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ConnectionConfig } from '../api.js'
import { Select } from '../components/Select.js'
import { coverageLabel, type TableItem, filterTables, qualifyTable, tableSchemas, updateTableSelection } from './table-catalog.js'

const typeOptions = [
  { value: '', label: '全部类型' },
  { value: 'BASE TABLE', label: '表' },
  { value: 'VIEW', label: '视图' },
  { value: 'MATERIALIZED VIEW', label: '物化视图' },
]
const typeLabels: Record<TableItem['type'], string> = {
  'BASE TABLE': '表',
  VIEW: '视图',
  'MATERIALIZED VIEW': '物化视图',
}

const scopeOptions = [
  { value: 'all', label: '全部', accessibleLabel: '全部表与视图' },
  { value: 'selected', label: '仅所选', accessibleLabel: '仅所选表与视图' },
] as const

type ScopeMode = typeof scopeOptions[number]['value']

export function TableCatalogSection({
  canEdit,
  selected,
  tables,
  loaded,
  error,
  loading,
  busy,
  onBrowse,
  onSaveScope,
  onInspect,
}: {
  canEdit: boolean
  selected: ConnectionConfig
  tables: TableItem[]
  loaded: boolean
  error: boolean
  loading: boolean
  busy: string
  onBrowse: () => void
  onSaveScope: (tables: string[]) => Promise<boolean>
  onInspect: (table: string, preview: boolean) => void
}) {
  const [search, setSearch] = useState('')
  const [schema, setSchema] = useState('')
  const [typeFilter, setTypeFilter] = useState('')
  const [mode, setMode] = useState<ScopeMode | null>(null)
  const [draft, setDraft] = useState(() => new Set<string>())
  const [saving, setSaving] = useState(false)
  const scopeId = useId()
  const scopeButton = useRef<HTMLButtonElement>(null)
  const scopeEditor = useRef<HTMLDivElement>(null)
  const saveButton = useRef<HTMLButtonElement>(null)
  const focusAfterEdit = useRef(false)
  const focusAfterFailure = useRef(false)
  const headerSelection = useRef<HTMLInputElement>(null)
  const editing = mode !== null
  const choosing = mode === 'selected'
  const unavailable = Boolean(busy) || loading || saving
  const schemas = tableSchemas(tables)
  const visible = filterTables(tables, { schema, typeFilter, search })
  const selectedVisible = visible.filter(item => draft.has(item.fullName)).length
  const allVisibleSelected = visible.length > 0 && selectedVisible === visible.length
  const mixedSelection = selectedVisible > 0 && !allVisibleSelected
  const configured = new Set((selected.tables ?? []).map(qualifyTable))
  const currentScope = configured.size ? `仅限 ${configured.size} 项` : '全部'
  const rangeFeedback = draft.size ? `已选 ${draft.size} 项` : '请至少选择 1 项'

  useEffect(() => {
    if (editing) scopeEditor.current?.querySelector<HTMLInputElement>('input:checked')?.focus()
  }, [editing])

  useEffect(() => {
    if (unavailable) return
    if (focusAfterEdit.current) {
      focusAfterEdit.current = false
      scopeButton.current?.focus()
    }
    if (focusAfterFailure.current) {
      focusAfterFailure.current = false
      saveButton.current?.focus()
    }
  }, [editing, unavailable])

  useEffect(() => {
    if (headerSelection.current) headerSelection.current.indeterminate = mixedSelection
  }, [choosing, mixedSelection, loaded])

  function openEditor() {
    setDraft(configured)
    setMode(configured.size ? 'selected' : 'all')
  }

  function closeEditor() {
    focusAfterEdit.current = true
    setMode(null)
  }

  async function saveScope() {
    if (unavailable || (choosing && !draft.size)) return
    setSaving(true)
    try {
      if (await onSaveScope(choosing ? [...draft] : [])) closeEditor()
      else focusAfterFailure.current = true
    } finally {
      setSaving(false)
    }
  }

  function updateSelection(names: readonly string[], checked: boolean) {
    setDraft(previous => updateTableSelection(previous, names, checked))
  }

  return <section className="dshDbCatalog" aria-label="表与视图目录" onKeyDown={event => {
    if (event.key !== 'Escape' || event.defaultPrevented || !editing || saving) return
    event.preventDefault()
    event.stopPropagation()
    closeEditor()
  }}>
    <div className="dshDbCatalogToolbar" role="group" aria-label="筛选表与视图">
      <Input type="search" className="dshDbInput dshDbCatalogSearch" aria-label="搜索表与视图" placeholder="搜索名称或注释"
        value={search} icon={<IconSearchOutlineRegular size={16} aria-hidden />}
        onChange={event => setSearch(event.target.value)} />
      <Select value={schema} ariaLabel="Schema" options={[
        { value: '', label: '全部 Schema' }, ...schemas.map(value => ({ value, label: value })),
      ]} onChange={setSchema} />
      <Select value={typeFilter} ariaLabel="类型" options={typeOptions} onChange={setTypeFilter} />
      <Button type="button" variant="outline" disabled={unavailable} onClick={onBrowse}>刷新</Button>
      {canEdit && !editing && <Button ref={scopeButton} type="button" variant="outline" className="dshDbCatalogScopeButton"
        aria-label={`配置模型可见范围，${currentScope}`} disabled={unavailable} onClick={openEditor}>
        <span>模型范围</span><strong>{currentScope}</strong>
      </Button>}
    </div>

    {editing && <div className="dshDbCatalogScopeEditor" ref={scopeEditor} aria-busy={saving}>
      <span id={`${scopeId}-label`}>模型范围</span>
      <div className="dshDbCatalogModes" role="radiogroup" aria-labelledby={`${scopeId}-label`}>
        {scopeOptions.map(option => <label key={option.value}>
          <input type="radio" name={scopeId} checked={mode === option.value} aria-label={option.accessibleLabel}
            onChange={() => setMode(option.value)} disabled={saving} />
          <span>{option.label}</span>
        </label>)}
      </div>
      {choosing && <span className="dshDbCatalogRangeFeedback" id={`${scopeId}-feedback`} role="status">{rangeFeedback}</span>}
      <div className="dshDbCatalogScopeActions">
        <Button type="button" variant="outline" size="sm" disabled={saving} onClick={closeEditor}>取消</Button>
        <Button ref={saveButton} type="button" variant="primary" size="sm" aria-busy={saving}
          aria-describedby={choosing ? `${scopeId}-feedback` : undefined}
          disabled={unavailable || (choosing && !draft.size)} onClick={() => void saveScope()}>保存</Button>
      </div>
    </div>}

    {loaded && <p className="dshDbCatalogCount" role="status">
      {visible.length} 项{visible.length !== tables.length && ` / 共 ${tables.length} 项`}
    </p>}
    {!loaded && <div className="dshDbCatalogState" aria-busy={!error || loading}>
      {error && !loading
        ? <p className="dshDbEmpty" role="alert">表与视图加载失败</p>
        : <><span className="dshDbCatalogSrOnly" role="status">正在加载表与视图</span>
          <div className="dshDbCatalogSkeleton" aria-hidden="true">
            {[0, 1, 2, 3, 4].map(index => <div key={index}><span /><span /><span /></div>)}
          </div></>}
    </div>}
    {loaded && <table className="dshDbCatalogTable" aria-label="表与视图" aria-busy={loading}>
      <thead><tr>
        {choosing && <th className="dshDbCatalogCheckboxCell" scope="col">
          <input ref={headerSelection} type="checkbox" className="dshDbCatalogCheckbox" checked={allVisibleSelected}
            aria-checked={mixedSelection ? 'mixed' : undefined} aria-label="全选当前筛选结果" title="全选当前筛选结果"
            disabled={unavailable || visible.length === 0}
            onChange={event => updateSelection(visible.map(item => item.fullName), event.target.checked)} />
        </th>}
        <th className="dshDbCatalogName" scope="col">名称</th>
        <th className="dshDbCatalogType" scope="col">类型</th>
        <th className="dshDbCatalogComment" scope="col">说明</th>
        <th className="dshDbCatalogActions" scope="col">操作</th>
      </tr></thead>
      <tbody>{visible.map(item => {
        const coverage = coverageLabel(item)
        const fields = <Button type="button" size="sm" variant="ghost" disabled={unavailable}
          aria-label={`字段，${item.fullName}`} onClick={event => {
            event.currentTarget.focus({ preventScroll: true })
            onInspect(item.fullName, false)
          }}>字段</Button>
        return <tr key={item.fullName}>
          {choosing && <td className="dshDbCatalogCheckboxCell">
            <input type="checkbox" className="dshDbCatalogCheckbox" aria-label={`选择 ${item.fullName}`}
              checked={draft.has(item.fullName)} disabled={unavailable}
              onChange={event => updateSelection([item.fullName], event.target.checked)} />
          </td>}
          <th className="dshDbCatalogName" scope="row"><code title={item.fullName}>{item.fullName}</code></th>
          <td className="dshDbCatalogType">{typeLabels[item.type]}</td>
          <td className="dshDbCatalogComment"><span title={item.comment ?? undefined}>{item.comment}</span></td>
          <td className="dshDbCatalogActions"><div>
            {coverage ? <Tooltip label={`字段${coverage}`}>{fields}</Tooltip> : fields}
            <Button type="button" size="sm" variant="ghost" disabled={unavailable}
              aria-label={`预览，${item.fullName}`} onClick={event => {
                event.currentTarget.focus({ preventScroll: true })
                onInspect(item.fullName, true)
              }}>预览</Button>
          </div></td>
        </tr>
      })}</tbody>
    </table>}
    {loaded && visible.length === 0 && <p className="dshDbEmpty" role="status">没有匹配的表或视图</p>}
  </section>
}
