import type { Role, Assignment, Access } from '../contracts/access.js'
import type { Storage } from '../database/iam.js'
import { advance, revision, syncRows } from '../database/rows.js'

const roles = (state: Access) => state.roles.map((r, index) =>
  [r.id, r.name, r.name.normalize('NFKC').toLowerCase(), r.createdBy, index])
const permissions = (state: Access) => state.roles.flatMap(r => {
  const delegated = new Map(r.delegable.map((key, i) => [key, i]))
  return r.permissions.map((key, i) => [r.id, key, i, delegated.get(key) ?? null, r.authors[key] ?? null])
})
const assignments = (state: Access) => state.assignments.map((a, index) => [a.organization, a.role, a.by, index])
const grants = (state: Access) => state.assignments.flatMap(a =>
  Object.entries(a.addedBy).map(([id, origin]) => [a.organization, a.role, id, origin.actor, origin.action]))

export function access(store: Storage) {
  const { namespace: ns, tables: t } = store
  return {
    load: () => store.run(async client => {
      const rev = await revision(client, store, 'access')
      const definitions = await client.query(`SELECT id,name,created_by FROM ${t.roles}
        WHERE namespace=$1 ORDER BY position`, [ns])
      const roles = new Map<string, Role>()
      for (const r of definitions.rows) roles.set(r.id, {
        id: r.id, name: r.name, createdBy: r.created_by, permissions: [], delegable: [], authors: {},
      })
      const keys = await client.query(`SELECT * FROM ${t.permissions} WHERE namespace=$1 ORDER BY role_id,position`, [ns])
      for (const r of keys.rows) {
        const role = roles.get(r.role_id)!
        role.permissions.push(r.permission_key)
        if (r.delegate_position !== null) role.delegable[r.delegate_position] = r.permission_key
        if (r.author_id) role.authors[r.permission_key] = r.author_id
      }
      const links = await client.query(`SELECT * FROM ${t.assignments} WHERE namespace=$1 ORDER BY position`, [ns])
      const assignments = new Map<string, Assignment>()
      for (const r of links.rows) assignments.set(r.organization_id + '/' + r.role_id, {
        organization: r.organization_id, role: r.role_id, by: r.assigned_by, addedBy: {},
      })
      const origins = await client.query(`SELECT * FROM ${t.grants} WHERE namespace=$1`, [ns])
      for (const r of origins.rows) {
        const link = assignments.get(r.organization_id + '/' + r.role_id)!
        link.addedBy[r.account_id] = { actor: r.actor_id, action: r.action }
      }
      return { revision: rev, roles: [...roles.values()], assignments: [...assignments.values()] }
    }),
    async save(token: object, before: Access, after: Access) {
      const client = store.client(token)
      await advance(client, store, 'access', before.revision, after.revision)
      await syncRows(client, ns, t.roles, ['id'], ['name','name_key','created_by','position'],
        roles(before), roles(after))
      await syncRows(client, ns, t.permissions, ['role_id','permission_key'], ['position','delegate_position','author_id'],
        permissions(before), permissions(after))
      await syncRows(client, ns, t.assignments, ['organization_id','role_id'], ['assigned_by','position'],
        assignments(before), assignments(after))
      await syncRows(client, ns, t.grants, ['organization_id','role_id','account_id'], ['actor_id','action'],
        grants(before), grants(after))
    },
  }
}
