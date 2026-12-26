import { z } from 'zod'

const rev = z.int().nonnegative()
const id = z.uuid()
const name = z.string().trim().min(1).max(80).regex(/^[^\p{Cc}\p{Cf}]+$/u)
const unique = (schema, key = item => item) => z.array(schema)
  .refine(rows => new Set(rows.map(key)).size === rows.length)
const ids = unique(id)
const key = z.string().regex(/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/).max(575)
const permissions = unique(key)
// Role definitions do not own a directory scope. Each assignment is made on
// one organization and records who authorized it and subsequent member adds.
const role = z.object({
  id, name, permissions, delegable: permissions, authors: z.record(key, id), createdBy: id.nullable().default(null),
}).refine(row => row.delegable.every(k => row.permissions.includes(k))
  && Object.keys(row.authors).every(k => row.permissions.includes(k)))
const assignment = z.strictObject({
  organization: id, role: id, by: id.nullable(),
  addedBy: z.record(id, z.strictObject({ actor: id, action: z.enum(['identity.org.add', 'accounts.members.approve']) })),
})
export const roleState = z.strictObject({
  revision: rev, roles: unique(role, row => row.id),
  assignments: unique(assignment, row => row.organization + '/' + row.role).default([]),
}).refine(data => data.assignments.every(row => data.roles.some(role => role.id === row.role)))

const write = (action, fields) => z.strictObject({
  action: z.literal(action), revision: rev, directoryRevision: rev, ...fields,
})
export const command = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('read'), section: z.enum(['members', 'organizations', 'roles', 'permissions']).optional() }),
  write('role.create', { name }),
  write('role.edit', { id, name }),
  write('role.permissions', { id, permissions, delegable: permissions }),
  write('role.delete', { id }),
  write('org.roles', { id, roles: ids }),
  ...['org.create', 'org.edit'].map(action => write(action, {
    ...(action === 'org.edit' && { id }), name, parentId: id.nullable(),
  })),
  write('org.delete', { id }),
  write('org.members', { id, add: ids, remove: ids }),
  write('member.approve', { id, version: rev, organizations: ids.min(1) }),
  ...['cancel', 'reset', 'enable', 'disable'].map(op => write('member.' + op, { id, version: rev })),
])
export class AccessError extends Error {
  constructor(status = 403, code = 'denied') { super(code); this.status = status }
}
export function requireAllowed(ok) { if (!ok) throw new AccessError() }
export function find(rows, id) {
  const item = rows.find(row => row.id === id)
  if (!item) throw new AccessError(404, 'missing')
  return item
}
