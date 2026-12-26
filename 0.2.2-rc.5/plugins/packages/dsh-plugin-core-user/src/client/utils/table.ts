import type { Member, Org, Person, SelectionItem, Snapshot } from '../../contracts/management'

export const status = (m: Member) => m.approval === 'pending' ? 'pending' : m.enabled ? 'active' : 'inactive'
export const toggle = (list: string[], id: string, value: boolean) =>
  value ? [...new Set([...list, id])] : list.filter(key => key !== id)
export const matches = (value: string, term: string) => value.toLocaleLowerCase().includes(term.trim().toLocaleLowerCase())


export function selectionItems(row: Org, people: Person[], roles: boolean): SelectionItem[] {
  if (roles) return row.options
  const available = new Set(row.add)
  return people.filter(person => available.has(person.id)).map(person => ({
    id: person.id, name: person.displayName, username: person.username, editable: true, selected: false,
  }))
}

// Only the initial visit defaults to the first row. An explicit blank selection means root.
export function directoryTarget(data: Pick<Snapshot, 'orgs' | 'orgParents'>, selected: string | null | undefined) {
  const row = selected === undefined ? data.orgs[0] : data.orgs.find(org => org.id === selected)
  const parent = row?.id ?? null
  const canCreate = (!selected || !!row) && data.orgParents.includes(parent)
  return { row, parent, canCreate }
}

export function pageNumbers(page: number, count: number) {
  return [...new Set([1, page - 1, page, page + 1, count])].filter(n => n > 0 && n <= count)
}
