/** persistence.iam — access view over a shared transaction. */
export interface Role {
  id: string; name: string; createdBy: string | null
  permissions: string[]; delegable: string[]; authors: Record<string, string>
}
export interface Assignment {
  organization: string; role: string; by: string | null
  addedBy: Record<string, { actor: string; action: 'identity.org.add' | 'accounts.members.approve' }>
}
export interface Access { revision: number; roles: Role[]; assignments: Assignment[] }

export interface AccessPersistenceV1 {
  readonly version: 1
  /** The token is opaque, provider-local, and expires when run settles. */
  transaction<T>(run: (transaction: object) => Promise<T>): Promise<T>
  readonly access: {
    load(): Promise<Access>
    save(transaction: object, previous: Access, next: Access): Promise<void>
  }
}
