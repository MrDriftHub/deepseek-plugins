import type { Organization, Directory } from '../contracts/identity.js'
import type { Storage } from '../database/iam.js'
import { advance, revision, syncRows } from '../database/rows.js'

const organizations = (state: Directory) => state.organizations.map((o, index) =>
  [o.id, o.parentId ?? null, o.name, o.name.normalize('NFKC').toLowerCase(), index])
const memberships = (state: Directory) => state.organizations.flatMap(o =>
  o.members.map((id, index) => [o.id, id, index]))

export function identity(store: Storage) {
  const { namespace: ns, tables: t } = store
  return {
    load: () => store.run(async client => {
      const rev = await revision(client, store, 'identity')
      const { rows } = await client.query(`SELECT o.id,o.name,o.parent_id,ARRAY(
        SELECT m.account_id FROM ${t.memberships} m WHERE m.namespace=o.namespace AND m.organization_id=o.id
        ORDER BY m.position) AS members FROM ${t.organizations} o WHERE o.namespace=$1 ORDER BY o.position`, [ns])
      const organizations = rows.map((r): Organization => ({
        id: r.id, name: r.name, members: r.members, ...(r.parent_id ? { parentId: r.parent_id } : {}),
      }))
      return { revision: rev, organizations }
    }),
    async save(token: object, before: Directory, after: Directory) {
      const client = store.client(token)
      await advance(client, store, 'identity', before.revision, after.revision)
      await syncRows(client, ns, t.organizations, ['id'], ['parent_id','name','name_key','position'],
        organizations(before), organizations(after))
      await syncRows(client, ns, t.memberships, ['organization_id','account_id'], ['position'],
        memberships(before), memberships(after))
    },
  }
}
