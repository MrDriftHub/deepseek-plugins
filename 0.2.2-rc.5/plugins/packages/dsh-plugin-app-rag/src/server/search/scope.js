import { canRead, requireValue, rows, string } from '../contracts/state.js'

export function searchable(library, userId, excluded) {
  return canRead(library, userId) && !library.closing && !library.deleting && !excluded.has(library.id)
}

// Freeze the candidate libraries once, before either retrieval branch. An
// explicitly opened library retains its existing opt-out override. Arrays
// always describe a non-empty subset of this account's enabled libraries.
export async function resolveScope(service, user, input, openedLibraryId) {
  const { libraryIds, libraryId } = input
  const excluded = new Set(openedLibraryId ? [] : service.repo.excluded.get(user.id) || [])
  const allowed = library => searchable(library, user.id, excluded)
  if (libraryIds !== undefined) {
    requireValue(!openedLibraryId && libraryId === undefined && Array.isArray(libraryIds) && libraryIds.length,
      400, '请选择有效的知识库范围')
    const selected = new Set()
    for (const value of libraryIds) {
      const library = service.library(user, string(value, 36, '知识库 ID'))
      requireValue(allowed(library), 403, '所选知识库不可用于检索')
      selected.add(library.id)
    }
    return { kind: 'selected', libraryIds: [...selected] }
  }
  if (openedLibraryId || libraryId !== undefined) {
    const lib = service.library(user, string(openedLibraryId || libraryId, 36, '知识库 ID'))
    return { kind: 'selected', libraryIds: allowed(lib) ? [lib.id] : [] }
  }
  const { metadata, libraries } = service.repo
  const ids = metadata
    ? (await metadata.searchableLibraryIds(user.id, excluded)).filter(id => allowed(libraries.get(id)))
    : rows(libraries).filter(allowed).map(lib => lib.id)
  return { kind: 'enabled', libraryIds: ids }
}
