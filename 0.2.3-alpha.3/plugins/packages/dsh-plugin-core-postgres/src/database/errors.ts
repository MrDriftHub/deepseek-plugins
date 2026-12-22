/** Persistence contract shared by this provider's database, storage and session units. */
export class DatabaseError extends Error {
  override readonly name = 'PersistenceError'
  constructor(readonly code: string, readonly targetMayContainData = false) {
    super('Persistence operation failed (' + code + ').')
  }
}
