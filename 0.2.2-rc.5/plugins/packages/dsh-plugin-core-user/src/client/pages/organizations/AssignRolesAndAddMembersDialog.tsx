import { useState, useMemo } from 'react'
import { Tooltip, Checkbox } from '@deepseek-ai/dsh-client-ui-primitives'
import { useWords } from '../../locales/messages'
import { type Dialog, type Form } from '../../../contracts/management'
import { status, matches, selectionItems } from '../../utils/table'
import { Search } from '../../components/Search'
import { DialogBox } from '../../components/DialogBox'

export function SelectionForm({ dialog, form }: {
  dialog: Extract<Dialog,{kind:'orgRoles' | 'orgMembers'}>; form: Form
}) {
  const l = useWords()
  const { row } = dialog
  const roles = dialog.kind === 'orgRoles'
  const options = useMemo(() => selectionItems(row,form.data.selectable,roles),[row,form.data.selectable,roles])
  const [chosen, choose] = useState(() => new Set(options.filter(item => item.selected).map(item => item.id)))
  const [q, setQ] = useState('')
  const visible = options.filter(item => matches(item.name + ' ' + (item.username ?? ''), q))
  const changed = options.some(item => chosen.has(item.id) !== item.selected)
  function update(id: string, on: boolean) {
    choose(current => {
      const next = new Set(current)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
  }
  return <DialogBox selection title={roles ? l.assign : l.add} form={form} disabled={!changed}
    note={(roles ? l.pickedRoles : l.pickedPeople).replace('{n}',String(chosen.size))}
    submit={() => form.save(roles ? {action:'org.roles', id:row.id, roles:[...chosen]}
      : {action:'org.members', id:row.id, add:[...chosen], remove:[]})}>
    <Search text={q} change={setQ} placeholder={roles ? l.roleSearch : l.peopleSearch}/>
    <div className="cu-scroll" key={q} tabIndex={0}>
      <table aria-label={row.name}>
        <thead><tr><th scope="col">{roles ? l.roleName : l.fullName}</th>
          {!roles && <th scope="col">{l.account}</th>}</tr></thead>
        <tbody>{visible.map(item => {
          const checked = chosen.has(item.id)
          return <tr key={item.id} data-selected={checked} data-locked={!item.editable}
            onClick={event => {
              if (!form.busy && item.editable && event.target instanceof Element && !event.target.closest('label'))
                update(item.id,!checked)
            }}>
            <td>
              <Tooltip label={item.editable ? item.name : l.lockedRole} onlyWhenClipped={item.editable}
                side="bottom" delayMs={500} portal>
                <div className="cu-choice"><Checkbox label={item.name} checked={checked} disabled={!item.editable}
                  onChange={on => update(item.id,on)}/></div>
              </Tooltip>
            </td>
            {!roles && <td><Tooltip label={item.username ?? ''} onlyWhenClipped side="bottom" delayMs={500} portal>
              <span className="cu-account">{item.username}</span>
            </Tooltip></td>}
          </tr>
        })}</tbody>
      </table>
      {!visible.length && <div role="status" className="cu-empty">
        {q.trim() ? l.noMatches : roles ? l.noRoles : l.noMembers}
      </div>}
    </div>
  </DialogBox>
}
