import { directory, DirectoryError, unique, nameKey, validTree } from '../validators/organization.js'
import { project } from '../services/memberships.js'

export function createDirectory(repository, initial, notify) {
  let state = directory.parse(initial)
  let projection = project(state)
  let pending
  let closed = false

  return {
    memberships: Object.freeze({
      snapshot: () => projection.snapshot(),
      forUser: accountId => projection.forUser(accountId),
    }),
    snapshot() { if (closed) throw new DirectoryError(503, 'unavailable'); return structuredClone(state) },
    async commit({ draft, guard, finish }) {
      if (closed) throw new DirectoryError(503, 'unavailable')
      if (pending || draft.revision !== state.revision) throw new DirectoryError(409, 'conflict')
      if (!unique(draft.organizations, nameKey)) throw new DirectoryError(409, 'duplicate')
      if (!validTree(draft.organizations)) throw new DirectoryError(422, 'parent')
      const next = directory.parse({ ...draft, revision: state.revision + 1 })
      guard()
      // Hold the previous public snapshot until the coordinated write succeeds.
      pending = finish(async transaction => {
        await repository.save(transaction, state, next)
        guard()
      }, () => {
        const structure = JSON.stringify(projection.snapshot().organizations)
        state = next
        projection = project(next)
        if (!closed) notify(structure !== JSON.stringify(projection.snapshot().organizations)
          ? 'organizations' : 'memberships', state.revision)
      })
      try { await pending }
      catch (error) {
        if (error?.code === 'WRITE_OUTCOME_UNKNOWN') { closed = true; notify() }
        throw error
      } finally { pending = undefined }
    },
    async close() {
      closed = true
      await pending
    },
  }
}
