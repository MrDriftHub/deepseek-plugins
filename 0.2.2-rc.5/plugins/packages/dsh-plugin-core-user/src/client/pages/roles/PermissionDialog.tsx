import { useState, Fragment } from 'react'
import { IconChevronDownOutlineRegular, IconChevronRightOutlineRegular, Checkbox } from '@deepseek-ai/dsh-client-ui-primitives'
import { useWords } from '../../locales/messages'
import { type Role, type Permission, type Form } from '../../../contracts/management'
import { toggle } from '../../utils/table'
import { DialogBox } from '../../components/DialogBox'

// A plugin contributes its entry first, followed by the tabs inside that panel.
// User management combines three independently owned permission namespaces.
export function navigation(catalog: Permission[]) {
  const pages = (nodes: Permission[]): Permission[] => nodes.flatMap(node =>
    node.deploymentOnly || node.type !== 'page' ? [] : [node, ...pages(node.children)])
  const user = ['accounts.view', 'accounts.members', 'identity.org', 'roles.view']
  const all = catalog.flatMap(group => pages(group.children))
  return catalog.flatMap(group => {
    const rows = group.key === 'accounts'
      ? user.flatMap(key => all.filter(page => page.key === key))
      : pages(group.children).filter(page => !user.includes(page.key))
    const [entry] = rows
    return entry ? [{ key:entry.key, label:entry.label, rows }] : []
  })
}

export function PermissionForm({row,form}: {row: Role; form: Form}) {
  const l = useWords()
  const sections = navigation(form.data.catalog)
  const current = new Set(sections.flatMap(section => section.rows.map(row => row.key)))
  const [use, setUse] = useState(() => row.permissions.filter(key => current.has(key)))
  const [give, setGive] = useState(() => row.delegable.filter(key => current.has(key)))
  const [expanded, setExpanded] = useState(() => {
    const active = sections.filter(s => s.rows.some(r => row.permissions.includes(r.key))).map(s => s.key)
    return active.length ? active : sections.slice(0,2).map(s => s.key)
  })
  const allowed = new Set(row.allowed)
  return <DialogBox wide title={l.permissions} form={form}
    note={l.use + ' ' + use.length + '　' + l.grant + ' ' + give.length}
    submit={() => form.save({ action:'role.permissions',id:row.id,permissions:use,delegable:give })}>
    <div className="cu-matrix"><table><thead><tr>
      <th>{l.function}</th><th>{l.action}</th><th>{l.usable}</th><th>{l.delegable}</th>
    </tr></thead><tbody>{sections.map(section => {
      const show = expanded.includes(section.key)
      return <Fragment key={section.key}>
        {(show ? section.rows : section.rows.slice(0, 1)).map(({key,label}) => {
          const primary = key === section.key
          const under = (other: string) => other === key || (primary && section.rows.some(page => page.key === other))
          const change = (current: string[], on: boolean) => on
            ? [...new Set([...current,section.key,key])] : current.filter(other => !under(other))
          const locked = !allowed.has(key) || !allowed.has(section.key) || use.some(other => under(other) && !allowed.has(other))
          return <tr key={key} className={primary ? 'cu-section' : undefined}>
            <td>{primary && (section.rows.length > 1
              ? <button type="button" aria-expanded={show} onClick={() => setExpanded(toggle(expanded,section.key,!show))}>
                  {show ? <IconChevronDownOutlineRegular size={14}/> : <IconChevronRightOutlineRegular size={14}/>}
                  {label}
                </button>
              : <span className="cu-single">{label}</span>)}</td>
            <td>{!primary && label}</td>
            <td><Checkbox className="cu-permission" label={label+' '+l.usable} checked={use.includes(key)}
              title={locked ? l.locked : undefined} disabled={locked}
              onChange={on => {
                setUse(change(use,on))
                if (on && primary && !show) setExpanded(toggle(expanded,key,true))
                if (!on) setGive(change(give,false))
              }}/></td>
            <td><Checkbox className="cu-permission" label={label+' '+l.delegable} checked={give.includes(key)}
              title={locked ? l.locked : undefined} disabled={locked || !use.includes(key)}
              onChange={on => setGive(change(give,on))}/></td></tr>
        })}
      </Fragment>
    })}</tbody></table></div>
  </DialogBox>
}
