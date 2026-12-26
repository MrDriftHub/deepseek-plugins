import { useWords } from '../../locales/messages'
import { type Snapshot, type Open } from '../../../contracts/management'
import { matches } from '../../utils/table'
import { Options } from '../../components/Options'
import { Paging } from '../../components/Paging'

export function Roles({ data, query, open }: {data: Snapshot; query: string; open: Open}) {
  const l = useWords()
  const rows = data.roles.filter(item => matches(item.name, query))
  if (!rows.length) return <div className="cu-empty">{query ? l.noMatches : l.noRoles}</div>
  return <Paging key={query} data={rows}>{page =>
    <table className="cu-roles"><thead><tr>
      <th>{l.roleName}</th><th>{l.use}</th><th>{l.grant}</th><th>{l.operation}</th>
    </tr></thead><tbody>{page.map(row => {
      const choices = (['edit','permissions','delete'] as const).filter(id => row.actions.includes(id))
      return <tr key={row.id}>
        <td title={row.name}>{row.name}</td>
        <td>{row.permissions.length}{l.items}</td><td>{row.delegable.length}{l.items}</td>
        <td><Options label={row.name + ' ' + l.more} items={choices.map(id => ({
          id, title:id === 'edit' ? l.rename : id === 'permissions' ? l.configure : l.delete,
          tip:id === 'edit' ? l.renameRole : id === 'permissions' ? l.permissions : l.deleteRole, danger:id==='delete',
        }))}
          onSelect={id => open(id==='edit' ? {kind:'role',row} : {kind:id==='delete'?'deleteRole':'permissions',row})}/></td>
      </tr>
    })}</tbody></table>
  }</Paging>
}
