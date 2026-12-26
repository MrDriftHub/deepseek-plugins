import { useState } from 'react'
import { Checkbox } from '@deepseek-ai/dsh-client-ui-primitives'
import { useWords } from '../../locales/messages'
import { type Dialog, type Form } from '../../../contracts/management'
import { toggle } from '../../utils/table'
import { DialogBox } from '../../components/DialogBox'

export function MemberDialog({ dialog, form }: {dialog: Extract<Dialog,{kind:'member'}>; form: Form}) {
  const l = useWords()
  const { action, row } = dialog
  const approve = action === 'approve'
  const [ids,setIds] = useState(row.organizations.map(o => o.id))
  const label = action === 'reset' ? l.password : l[action]
  return <DialogBox title={label} form={form} confirm={l[action]}
    danger={action === 'cancel' || action === 'disable'} disabled={approve && !ids.length}
    submit={() => form.save({ action: 'member.' + action, id:row.id, version:row.version, ...(approve && {organizations:ids}) })}>
    <strong>{row.displayName}</strong>
    {approve ? <><strong>{l.organization}</strong>
      {form.data.approvals.length ? <div className="cu-checklist">{form.data.scopes.filter(o => form.data.approvals.includes(o.id))
        .map(o => <Checkbox key={o.id} label={o.name} checked={ids.includes(o.id)} onChange={on => setIds(toggle(ids,o.id,on))}/>)}</div>
        : <p>{l.noApproval}</p>}</> : <p>{l[(action + 'Confirm') as 'cancelConfirm'|'resetConfirm'|'enableConfirm'|'disableConfirm']}</p>}
  </DialogBox>
}
