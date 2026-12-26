import { ownerOf } from '../contracts/state.js'

export const retentionMs = 30 * 24 * 60 * 60 * 1000

// Called inside the RAG writer. A missing or disabled account is never a deletion receipt.
export async function retireAccounts(service, lifecycle, administrator, time) {
  if (typeof lifecycle?.deletions !== 'function' || typeof lifecycle.state !== 'function') return
  const { repo, signal } = service
  const deleted = new Map(lifecycle.deletions().map(({ accountId, revision }) => [accountId, revision]))
  if (!deleted.size) return
  function receipt(id) {
    const revision = deleted.get(id)
    if (!Number.isSafeInteger(revision) || revision < 1 || id === administrator) return
    const state = lifecycle.state(id)
    if (state?.kind === 'member' && state.status === 'deleted' && state.revision === revision) return revision
  }
  const adminState = administrator && lifecycle.state(administrator)
  const hasCustodian = adminState?.kind === 'deployment-administrator' && adminState.status === 'active'
  for (const [id, doc] of Array.from(repo.docs.entries())) {
    signal.throwIfAborted()
    const revision = receipt(ownerOf(doc))
    if (!revision || doc.status === 'deleting') continue
    const library = repo.libraries.get(doc.libraryId)
    if (library?.deleting) continue
    if (
      doc.visibility === 'public' &&
      library?.visibility === 'public' &&
      !library.closing &&
      !doc.target &&
      service.hasPublication(doc) &&
      doc.status !== 'uploading' &&
      doc.retiredAt === undefined
    ) {
      if (hasCustodian) await repo.docs.put(id, { ...doc, ownerId: administrator, sshHome: undefined })
      continue
    }
    if (doc.retiredAt === undefined) {
      await repo.docs.put(id, { ...doc, status: 'archived', retiredAt: time, retirementRevision: revision })
    } else if (doc.retirementRevision === revision && time - doc.retiredAt >= retentionMs) {
      try {
        await service.finishDelete(doc)
      } catch {
        /* The sealed record tracks remaining files for the next pass. */
      }
    }
  }
  for (const [id, library] of Array.from(repo.libraries.entries())) {
    signal.throwIfAborted()
    if (library.deleting) continue
    const revision = receipt(ownerOf(library))
    if (!revision) continue
    if (library.visibility === 'public' && !library.closing && library.retiredAt === undefined) {
      if (hasCustodian) await repo.libraries.put(id, { ...library, ownerId: administrator })
    } else if (library.retiredAt === undefined) {
      await repo.libraries.put(id, {
        ...library,
        retiredAt: time,
        retirementRevision: revision,
        rebuildJob: undefined,
      })
    } else if (
      revision === library.retirementRevision &&
      time - library.retiredAt >= retentionMs &&
      !Array.from(repo.docs.entries()).some(([, doc]) => doc.libraryId === id)
    ) {
      await repo.libraries.delete(id)
    }
  }
  for (const [accountId] of Array.from(repo.excluded.entries()))
    if (receipt(accountId)) await repo.excluded.delete(accountId)
}
