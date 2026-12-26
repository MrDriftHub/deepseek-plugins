import { useState } from 'react'
import { Button, Tooltip, Toast, IconPlusOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { useWords } from '../locales/messages'
import { type AccessState, type Form, type Management } from '../../contracts/management'
import { toggle, directoryTarget } from '../utils/table'
import { Options } from '../components/Options'
import { Search } from '../components/Search'
import { Members } from './members/MemberTable'
import { Directory } from './organizations/OrganizationTree'
import { Roles } from './roles/RoleTable'
import { Editor } from './ManagementDialog'
import { usePageSize } from '../hooks/usePageSize'
import { useManagement } from '../hooks/useManagement'

export function Page({state,management}: {state: AccessState; management: Management}) {
  const l = useWords()
  const { tabs, tab, selectTab, data, selected, select, collapsed, setCollapsed, error,
    busy, formError, editor, open, save, notice, notify } = useManagement(state, management)
  const [query,search] = useState('')
  const [filter,filterBy] = useState('all')
  const page = usePageSize(!!data)
  if (!data) return <main className="cu-page">{error ? <div role="alert" className="cu-empty">{error}</div>
    : <div aria-label={l.loading} aria-busy="true" className="cu-skeleton">{Array.from({length:9},(_,i)=><i key={i}/>)}</div>}</main>
  const { row, parent, canCreate } = directoryTarget(data,selected)
  const createLabel = row ? l.createUnder.replace('{name}', () => row.name) : l.createRoot
  const form: Form = {data:editor?.data ?? data,busy,save,close:() => open(),error:formError}
  return <main ref={page} className="cu-page" aria-label={l.title}>
    <h1>{l.title}</h1>
    <div className="cu-nav"><div role="tablist" aria-label={l.title}>
      {tabs.map(id => <button key={id} role="tab" aria-selected={tab === id}
        onClick={() => { selectTab(id); search(''); filterBy('all') }}>{l[id]}</button>)}
    </div><div className="cu-tools">
      {tab === 'directory' && canCreate &&
        <Tooltip label={createLabel} side="bottom" align="end" delayMs={500} portal>
          <Button variant="primary" aria-label={createLabel} onClick={() => open({kind:'org',parent})}>
            <IconPlusOutlineRegular size={15}/>{l.newOrg}
          </Button>
        </Tooltip>}
      {tab !== 'directory' && <>
        <Search text={query} change={search} placeholder={tab === 'members' ? l.peopleSearch : l.roleSearch}/>
        {tab === 'members' ? <Options label={l.filter} selected={filter}
          items={(['all','pending','active','inactive'] as const).map(id => ({id,title:l[id]}))}
          onSelect={filterBy} button={<><svg viewBox="0 0 16 16" width="15" height="15" stroke="currentColor" strokeWidth="1.35"
            fill="none" strokeLinecap="round" aria-hidden="true"><path d="M1.5 3h13M4 8h8m-6 5h4"/></svg>
            {filter === 'all' ? l.filter : l[filter as 'pending'|'active'|'inactive']}</>}/>
          : data.createRole &&
            <Button variant="primary" onClick={() => open({kind:'role'})}><IconPlusOutlineRegular size={15}/>{l.new}</Button>}
      </>}
    </div></div>
    <section role="tabpanel" className="cu-content">
      {tab === 'members' && <Members members={data.people} query={query} filter={filter} open={open}/>}
      {tab === 'directory' && <Directory data={data} selected={row} select={select} open={open}
        collapsed={collapsed} setExpanded={(id, expanded) => setCollapsed(ids => toggle(ids,id,!expanded))}/>}
      {tab === 'roles' && <Roles data={data} query={query} open={open}/>}
    </section>
    {editor && <Editor form={form} dialog={editor.dialog}/>}
    {notice && <Toast key={notice.id} text={notice.text} tone={notice.success ? 'success' : undefined}
      onDone={() => notify(undefined)}/>}
  </main>
}
