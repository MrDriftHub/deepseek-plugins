import { randomUUID } from 'node:crypto'
import { DirectoryError, validTree } from '../validators/organization.js'
import { lookup } from './hierarchy.js'

// Work only on a command's isolated snapshot. Final validation runs again at commit.
export const organizations = {
  create({ organizations: rows }, { name, parentId }) {
    if (parentId) lookup(rows, parentId)
    const id = randomUUID()
    rows.push({ id, name, ...(parentId && { parentId }), members: [] })
    return id
  },
  rename({ organizations: rows }, { id, name }) {
    lookup(rows, id).name = name
  },
  move({ organizations: rows }, { id, parentId }) {
    const row = lookup(rows, id)
    if (parentId) lookup(rows, parentId)
    if (!validTree(rows.map(item => item.id === id ? { ...item, parentId } : item))) {
      throw new DirectoryError(422, 'parent')
    }
    if (parentId) row.parentId = parentId
    else delete row.parentId
  },
  delete({ organizations: rows }, { id }) {
    const row = lookup(rows, id)
    if (rows.some(child => child.parentId === id)) throw new DirectoryError(409, 'children')
    if (row.members.length) throw new DirectoryError(409, 'members')
    rows.splice(rows.indexOf(row), 1)
  },
}
