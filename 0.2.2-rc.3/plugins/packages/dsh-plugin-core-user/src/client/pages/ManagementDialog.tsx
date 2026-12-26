import { useWords } from '../locales/messages'
import { type Dialog, type Form } from '../../contracts/management'
import { DialogBox } from '../components/DialogBox'
import { MemberDialog } from './members/MemberDialog'
import { OrgForm } from './organizations/OrganizationDialog'
import { SelectionForm } from './organizations/AssignRolesAndAddMembersDialog'
import { RoleForm } from './roles/RoleDialog'
import { PermissionForm } from './roles/PermissionDialog'

export function Editor({dialog,form}:{dialog: Dialog; form: Form}) {
  const l = useWords()
  switch (dialog.kind) {
    case 'remove': {
      const {row,person} = dialog
      return <DialogBox form={form} title={l.remove} confirm={l.remove} danger
        submit={() => form.save({action:'org.members',id:row.id,add:[],remove:[person.id]})}>
        <p>{l.title === '用户管理' ? '将「' + person.displayName + '」从「' + row.name + '」移除？'
          : 'Remove ' + person.displayName + ' from ' + row.name + '?'}</p>
      </DialogBox>
    }
    case 'member': return <MemberDialog dialog={dialog} form={form}/>
    case 'org': return <OrgForm dialog={dialog} form={form}/>
    case 'orgRoles':
    case 'orgMembers': return <SelectionForm dialog={dialog} form={form}/>
    case 'role': return <RoleForm row={dialog.row} form={form}/>
    case 'permissions': return <PermissionForm row={dialog.row} form={form}/>
    case 'deleteRole':
    case 'deleteOrg': {
      const kind = dialog.kind === 'deleteRole' ? 'role' : 'org'
      return <DialogBox form={form} title={l[dialog.kind]} confirm={l.delete} danger
        submit={() => form.save({action:kind+'.delete', id:dialog.row.id})}>
        <p>{dialog.kind === 'deleteRole'
          ? (l.title === '用户管理' ? '删除「' + dialog.row.name + '」将影响 ' + dialog.row.count + ' 个组织。'
            : 'Deleting “' + dialog.row.name + '” will affect ' + dialog.row.count + ' organizations.')
          : l.confirm + '「' + dialog.row.name + '」？'}</p>
      </DialogBox>
    }
  }
}
