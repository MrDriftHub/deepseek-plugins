import { DirectoryError } from '../validators/organization.js'

export function lookup(rows, id) {
  const row = rows.find(item => item.id === id)
  if (!row) throw new DirectoryError(404, 'missing')
  return row
}

// All inputs come from the validated committed tree. Never expose member IDs here.
export function hierarchy(snapshot) {
  const tree = {
    tree: snapshot,
    get: id => lookup(snapshot().organizations, id),
    ancestors(id) {
      const rows = new Map(snapshot().organizations.map(row => [row.id, row]))
      const result = []
      let current = rows.get(id)
      while (current?.parentId) {
        current = rows.get(current.parentId)
        result.push(current)
      }
      return result
    },
    descendants(id) {
      const children = new Map()
      for (const row of snapshot().organizations) {
        if (!children.has(row.parentId)) children.set(row.parentId, [])
        children.get(row.parentId).push(row)
      }
      const result = [...(children.get(id) ?? [])]
      for (const row of result) result.push(...(children.get(row.id) ?? []))
      return result
    },
    isDescendant: (id, parent) => tree.ancestors(id).some(row => row.id === parent),
  }
  return tree
}
