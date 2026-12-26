import { useState } from 'react'
import { Input } from '@deepseek-ai/dsh-client-ui-primitives'
import { useWords } from '../../locales/messages'
import { type Role, type Form } from '../../../contracts/management'
import { DialogBox } from '../../components/DialogBox'

export function RoleForm({row, form}: {row?: Role; form: Form}) {
  const l = useWords()
  const [name, setName] = useState(row?.name ?? '')
  return <DialogBox title={row ? l.renameRole : l.createRole} form={form} disabled={!name.trim()}
    submit={() => form.save({action:row ? 'role.edit' : 'role.create', ...(row && {id:row.id}), name})}>
    <label className="cu-field">{l.roleName}<Input maxLength={80} value={name} onChange={e => setName(e.target.value)}/></label>
  </DialogBox>
}
