/** persistence.iam — identity view over a shared transaction. */
export interface Organization { id: string; parentId?: string; name: string; members: string[] }
export interface Directory { revision: number; organizations: Organization[] }

export interface IdentityPersistenceV1 {
  readonly version: 1
  readonly identity: {
    load(): Promise<Directory>
    save(transaction: object, previous: Directory, next: Directory): Promise<void>
  }
}
