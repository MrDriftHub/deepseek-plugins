import { useState } from 'react'
import { Button, IconSearchOutlineRegular, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import { InspectionDialog, PreviewCell, usePreviewCopyNotice } from '../components/InspectionDialog.js'
import { Select } from '../components/Select.js'
import { FUNCTION_KINDS, filterFunctions, functionKindLabel, functionSchemas, type FunctionItem } from './function-catalog.js'

function routineSignature(item: FunctionItem): string {
  return `${item.fullName}(${item.arguments})`
}

function RoutineDetails({ item, onClose }: { item: FunctionItem; onClose: () => void }) {
  const { reportCopy, notice } = usePreviewCopyNotice()
  const rows = [
    { label: '类型', value: functionKindLabel(item.kind) },
    { label: '签名', value: routineSignature(item), code: true },
    ...(item.returns ? [{ label: '返回类型', value: item.returns, code: true }] : []),
    { label: '语言', value: item.language },
    ...(item.comment ? [{ label: '注释', value: item.comment }] : []),
  ]

  return <InspectionDialog title={item.fullName} className="dshDbRoutineDialog" onClose={onClose}>
    <div className="dshDbInspectionPanel">
      <div className="dshDbInspectionScroll" role="region" aria-label="函数详情" tabIndex={0}>
        <table className="dshDbInspectionTable dshDbRoutineDetailTable" aria-label="函数详情">
          <colgroup><col className="dshDbRoutinePropertyColumn" /><col /></colgroup>
          <thead><tr><th scope="col">项目</th><th scope="col">内容</th></tr></thead>
          <tbody>{rows.map(row => <tr key={row.label}>
            <th scope="row">{row.label}</th>
            <td data-code={row.code}><PreviewCell value={row.value} onCopy={reportCopy} /></td>
          </tr>)}</tbody>
        </table>
      </div>
    </div>
    {notice}
  </InspectionDialog>
}

export function FunctionCatalogSection({ functions, loaded, loading, error, busy, onRefresh }: {
  functions: FunctionItem[]
  loaded: boolean
  loading: boolean
  error: boolean
  busy: string
  onRefresh: () => void
}) {
  const [schema, setSchema] = useState('')
  const [kind, setKind] = useState('')
  const [search, setSearch] = useState('')
  const [inspected, setInspected] = useState<FunctionItem | null>(null)
  const visible = filterFunctions(functions, { schema, kind, search })
  const nameCounts = new Map<string, number>()
  for (const item of functions) nameCounts.set(item.fullName, (nameCounts.get(item.fullName) ?? 0) + 1)

  return <section className="dshDbCatalog" aria-label="函数与存储过程目录">
    <div className="dshDbCatalogToolbar" role="group" aria-label="筛选函数与存储过程">
      <Input type="search" className="dshDbInput dshDbCatalogSearch" value={search} aria-label="搜索函数与存储过程"
        placeholder="搜索名称、签名或注释" icon={<IconSearchOutlineRegular size={16} aria-hidden />}
        onChange={event => setSearch(event.target.value)} />
      <Select value={schema} ariaLabel="Schema" options={[
        { value: '', label: '全部 Schema' }, ...functionSchemas(functions).map(value => ({ value, label: value })),
      ]} onChange={setSchema} />
      <Select value={kind} ariaLabel="类型" options={[
        { value: '', label: '全部类型' }, ...FUNCTION_KINDS.map(value => ({ value, label: functionKindLabel(value) })),
      ]} onChange={setKind} />
      <Button type="button" variant="outline" disabled={Boolean(busy) || loading} onClick={onRefresh}>刷新</Button>
    </div>

    {!loaded && <div className="dshDbCatalogState" aria-busy={!error || loading}>
      {error && !loading
        ? <p className="dshDbEmpty" role="alert">函数与存储过程加载失败</p>
        : <><span className="dshDbCatalogSrOnly" role="status">正在加载函数与存储过程</span>
          <div className="dshDbCatalogSkeleton" aria-hidden="true">
            {[0, 1, 2, 3, 4].map(index => <div key={index}><span /><span /><span /></div>)}
          </div></>}
    </div>}
    {loaded && <>
      <p className="dshDbCatalogCount" role="status">
        {visible.length} 项{visible.length !== functions.length ? ` / 共 ${functions.length} 项` : ''}
      </p>
      <table className="dshDbCatalogTable dshDbRoutineCatalog" aria-label="函数与存储过程" aria-busy={loading}>
        <thead><tr>
          <th className="dshDbCatalogName" scope="col">名称</th>
          <th className="dshDbCatalogType" scope="col">类型</th>
          <th className="dshDbCatalogComment" scope="col">注释</th>
        </tr></thead>
        <tbody>{visible.map(item => {
          const overloaded = (nameCounts.get(item.fullName) ?? 0) > 1
          const label = overloaded ? routineSignature(item) : item.fullName
          return <tr key={JSON.stringify([item.schema, item.name, item.arguments, item.kind])}>
            <th className="dshDbCatalogName" scope="row">
              <button type="button" className="dshDbRoutineTrigger" aria-haspopup="dialog" aria-label={overloaded ? label : undefined}
                title={label} onClick={event => {
                  event.currentTarget.focus({ preventScroll: true })
                  setInspected(item)
                }}><code>{item.fullName}</code></button>
            </th>
            <td className="dshDbCatalogType">{functionKindLabel(item.kind)}</td>
            <td className="dshDbCatalogComment"><span title={item.comment ?? undefined}>{item.comment}</span></td>
          </tr>
        })}</tbody>
      </table>
      {visible.length === 0 && <p className="dshDbEmpty" role="status">没有匹配的函数或存储过程</p>}
    </>}
    {inspected && <RoutineDetails item={inspected} onClose={() => setInspected(null)} />}
  </section>
}
