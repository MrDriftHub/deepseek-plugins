import { type ReactNode } from 'react'
import { IconChevronDownOutlineRegular, IconChevronRightOutlineRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import { useWords } from '../../locales/messages'
import { type Member, type Org, type Snapshot, type Open } from '../../../contracts/management'
import { Options, type Choice } from '../../components/Options'
import { Members } from '../members/MemberTable'

function NodeIcon({ branch }: {branch: boolean}) {
  return <svg width="16" height="16" viewBox="0 0 20 20" stroke="currentColor" strokeWidth="1.4"
    strokeLinecap="round" strokeLinejoin="round" fill="none" aria-hidden="true">
    {branch ? <path d="M7 2h6v5H7zM10 7v3M4 13v-3h12v3M1.5 13h5v5h-5zM13.5 13h5v5h-5z"/>
      : <path d="M2 18h16M4 18V3h9v15M13 8h3v10M7 6h3M7 9h3M7 12h3M8 18v-3h2v3"/>}
  </svg>
}

export function Directory({ data, selected, select, open, collapsed, setExpanded }: {
  data: Snapshot; selected?: Org; select(id: string | null): void; open: Open
  collapsed: string[]; setExpanded(id: string, expanded: boolean): void
}) {
  const l = useWords()
  if (!data.orgs.length) return <div className="cu-empty">{l.noOrg}</div>
  const ids = new Set(data.orgs.map(row => row.id))
  const children = new Map<string, Org[]>()
  for (const row of data.orgs) {
    const parent = row.parentId && ids.has(row.parentId) ? row.parentId : ''
    if (!children.has(parent)) children.set(parent, [])
    children.get(parent)!.push(row)
  }
  function branch(row: Org, depth: number): React.ReactNode {
    const { id, name, actions } = row
    const nested = children.get(id) ?? []
    const expanded = !collapsed.includes(id)
    const menu: Choice[] = []
    if (actions.includes('edit')) menu.push({id:'edit',title:l.rename,tip:l.renameOrg})
    else if (actions.includes('move')) menu.push({id:'edit',title:l.move,tip:l.moveOrg})
    if (actions.includes('roles')) menu.push({id:'roles',title:l.assignAction,tip:l.assign})
    if (actions.includes('add')) menu.push({id:'members',title:l.addAction,tip:l.add})
    if (actions.includes('delete')) menu.push({id:'delete',title:l.delete,tip:l.deleteOrg,danger:true})
    const invoke = (action: string) => {
      if (action === 'edit') open({kind:'org',row})
      else if (action === 'roles') open({kind:'orgRoles',row})
      else if (action === 'members') open({kind:'orgMembers',row})
      else if (action === 'delete') open({kind:'deleteOrg',row})
    }
    const leading = { paddingInlineStart: 12 + Math.min(depth * 12, 72) }
    return <li key={id}>
      <div className="cu-node" data-current={selected?.id === id}>
        <div className="cu-node-main">
          {!!nested.length && <button className="cu-expander" style={leading} aria-label={name}
            aria-expanded={expanded} onClick={() => setExpanded(id,!expanded)}>
            <NodeIcon branch/>
            {expanded ? <IconChevronDownOutlineRegular size={16}/> : <IconChevronRightOutlineRegular size={16}/>}
          </button>}
          <Tooltip label={name} onlyWhenClipped side="bottom" delayMs={500} portal>
            <button className="cu-node-label" style={nested.length ? undefined : leading}
              aria-current={selected?.id === id ? 'true' : undefined} onClick={() => select(id)}>
              {!nested.length && <NodeIcon branch={false}/>}<span>{name}</span>
            </button>
          </Tooltip>
        </div>
        <Options align="start" label={name + ' ' + l.more} items={menu} onSelect={invoke}/>
      </div>
      {expanded && !!nested.length && <ul>{nested.map(child => branch(child, depth + 1))}</ul>}
    </li>
  }
  const members: Member[] = (selected?.members ?? []).map(item => ({ ...item, version:0, actions:[] }))
    .sort((a,b) => Number(b.approval === 'pending') - Number(a.approval === 'pending'))
  return <div className="cu-directory">
    <nav className="cu-tree" aria-label={l.directory}
      onClick={event => {
        if (event.target === event.currentTarget || event.target instanceof HTMLUListElement) select(null)
      }}
      onKeyDown={event => {
        if (event.key === 'Escape' && event.currentTarget.contains(event.target as Node)) select(null)
      }}><ul>
      {children.get('')?.map(org => branch(org, 0))}
    </ul></nav>
    <div className="cu-directory-table">
      {selected ? <Members key={selected.id} members={members} query="" filter="all" directory={selected} open={open}/>
        : <div className="cu-empty">{l.chooseOrg}</div>}
    </div>
  </div>
}
