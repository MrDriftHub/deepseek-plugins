import { useState } from 'react'
import { Input } from '@deepseek-ai/dsh-client-ui-primitives'
import { useWords } from '../../locales/messages'
import { type Dialog, type Form } from '../../../contracts/management'
import { DialogBox } from '../../components/DialogBox'
import { ScopeSelect } from '../../components/ScopeSelect'

export function OrgForm({ dialog, form }: {dialog: Extract<Dialog,{kind:'org'}>; form: Form}) {
  const l = useWords()
  const { row } = dialog
  const { data } = form
  const [name, setName] = useState(row?.name ?? '')
  const [moveTo, setMoveTo] = useState(row?.parentId ?? null)
  const editable = !row || row.actions.includes('edit')
  const parentId = row ? moveTo : dialog.parent ?? null
  const title = row ? (editable ? l.renameOrg : l.moveOrg) : (parentId ? l.createChild : l.createRoot)
  return <DialogBox title={title} form={form} disabled={!name.trim()}
    submit={() => form.save({ action:row ? 'org.edit' : 'org.create', ...(row && {id:row.id}), name, parentId })}>
    <label className="cu-field">{l.orgName}<Input value={name} maxLength={80} disabled={!editable}
      onChange={e => setName(e.target.value)}/></label>
    {row?.actions.includes('move') && <ScopeSelect label={l.parent} empty={l.noParent}
      ids={[...new Set([row.parentId ?? null, ...row.moveParents])]}
      value={moveTo} setValue={setMoveTo} data={data.scopes}/>}
  </DialogBox>
}
