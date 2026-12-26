import { z } from 'zod'

const revision = z.int().nonnegative()
const id = z.uuid()
const label = z.string().trim().min(1).max(80).regex(/^[^\p{Cc}]+$/u)
const members = z.array(z.string().min(1).max(128)).refine(ids => ids.length === new Set(ids).size)
const entry = z.strictObject({ id, name: label, members })
const organization = entry.extend({ parentId: id.optional() })

// Parent links are arbitrary, including on storage restore. Traverse iteratively so
// the depth of the organization's structure does not depend on the JS stack.
export function validTree(rows) {
  const parents = new Map(rows.map(row => [row.id, row.parentId]))
  const checked = new Set()
  for (const row of rows) {
    const chain = new Set()
    let current = row.id
    while (current && !checked.has(current)) {
      if (!parents.has(current) || chain.has(current)) return false
      chain.add(current)
      current = parents.get(current)
    }
    for (const key of chain) checked.add(key)
  }
  return true
}

export function unique(rows, key) {
  return new Set(rows.map(key)).size === rows.length
}
export const nameKey = row => (row.parentId ?? '') + '/' + row.name.normalize('NFKC').toLowerCase()
export const directory = z.strictObject({
  revision,
  organizations: z.array(organization),
}).refine(({ organizations }) => unique(organizations, row => row.id)
  && validTree(organizations) && unique(organizations, nameKey))

export class DirectoryError extends Error {
  constructor(status, code) {
    super(code)
    this.status = status
  }
}
