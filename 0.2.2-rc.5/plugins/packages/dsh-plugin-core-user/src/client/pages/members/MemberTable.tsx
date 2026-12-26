import { useWords } from '../../locales/messages'
import { type Member, type Org, type Open } from '../../../contracts/management'
import { status, matches } from '../../utils/table'
import { Options } from '../../components/Options'
import { Names } from '../../components/Names'
import { Paging } from '../../components/Paging'

export function Members({ members, query, filter, open, directory }: {
  members: Member[]; query: string; filter: string; open: Open; directory?: Org
}) {
  const l = useWords()
  const rows = members.filter(m => matches(m.displayName + ' ' + m.username, query)
    && (filter === 'all' || status(m) === filter))
  return <Paging key={query + filter} data={rows}>{page => <><table className="cu-members">
    <thead><tr><th>{l.fullName}</th><th>{directory ? l.unit : l.organization}</th><th>{l.role}</th><th>{l.status}</th><th>{l.operation}</th></tr></thead>
    <tbody>{page.map(row => <tr key={row.id}>
      <td title={row.displayName}>{row.displayName}</td>
      <td><Names items={row.organizations}/></td><td><Names items={row.roles}/></td>
      <td><span className="cu-state" data-status={status(row)}>{l[status(row)]}</span></td>
      <td>{directory
        ? directory.remove.includes(row.id) &&
          <button className="cu-remove" onClick={() => open({kind:'remove',row:directory,person:row})}>{l.remove}</button>
        : <Options label={row.displayName + ' ' + l.more}
          items={row.actions.map(id => ({id, title:l[id], tip:id === 'reset' ? l.password : undefined, danger:id === 'cancel'}))}
          onSelect={id => open({kind:'member', row, action:id as Member['actions'][number]})}/>}
      </td>
    </tr>)}</tbody></table>
    {!rows.length && <div className="cu-empty">{filter !== 'all' || query ? l.noMatches : l.noMembers}</div>}
  </>}</Paging>
}
