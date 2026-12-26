export const sections = ['accounts.members', 'identity.org', 'roles.view'] as const
export interface AccessState {
  can(key: string): boolean
  subscribe(notify: () => void): () => void
}
export type Item = { id: string; name: string }
export type Person = { id: string; username: string; displayName: string }
export type AccountAction = 'approve' | 'cancel' | 'reset' | 'enable' | 'disable'
export type Member = Person & {
  approval: string; enabled: boolean; actions: AccountAction[]; version: number
  organizations: Item[]; roles: Item[]
}
export type DirectoryMember = Person & Pick<Member, 'approval' | 'enabled' | 'organizations' | 'roles'>
export type RoleOption = Item & { selected: boolean; editable: boolean }
export type Org = Item & { parentId?: string; actions: string[]; moveParents: (string | null)[]; add: string[]; remove: string[]
  members: DirectoryMember[]; options: RoleOption[] }
export type Role = Item & { count: number; actions: string[]
  permissions: string[]; delegable: string[]; allowed: string[] }
export type Permission = { key: string; label: string; type?: string; deploymentOnly?: boolean; children: Permission[] }
export type Snapshot = {
  revision: number; directoryRevision: number; tabs: string[]; people: Member[]
  selectable: Person[]
  orgs: Org[]; roles: Role[]; scopes: Item[]; approvals: string[]
  orgParents: (string | null)[]; createRole: boolean
  catalog: Permission[]
}
export type Dialog =
  | { kind: 'remove'; row: Org; person: Person }
  | { kind: 'member'; action: AccountAction; row: Member }
  | { kind: 'role'; row?: Role }
  | { kind: 'permissions'; row: Role }
  | { kind: 'deleteRole'; row: Role }
  | { kind: 'org'; row?: Org; parent?: string | null }
  | { kind: 'orgRoles'; row: Org }
  | { kind: 'orgMembers'; row: Org }
  | { kind: 'deleteOrg'; row: Org }

export type Command = { action: string; [key: string]: unknown }
export interface Form {
  data: Snapshot
  close(): void
  save(input: Command): void
  busy: boolean
  error?: string
}
export type Open = (dialog: Dialog) => void

export type SelectionItem = RoleOption & { username?: string }

export interface Management {
  subscribe(listener: (sections: readonly string[]) => void): () => void
  execute(input: {action: 'read'; section: 'members' | 'organizations' | 'roles' | 'permissions'}, signal: AbortSignal): Promise<Snapshot>
  execute(input: Command, signal: AbortSignal): Promise<{ok: true}>
}
