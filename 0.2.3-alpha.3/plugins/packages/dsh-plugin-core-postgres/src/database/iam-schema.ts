import { authenticationSchema } from '../authentication/schema.js'
import { identitySchema } from '../identity/schema.js'
import { accessSchema } from '../access/schema.js'
import type { PoolClient } from 'pg'
import type { PostgresDatabase } from './index.js'

export function tables(db: PostgresDatabase) {
  return {
    accounts: db.table('user_accounts'),
    credentials: db.table('user_credentials'),
    deletions: db.table('user_account_deletions'),
    sessions: db.table('user_sessions'),
    bindings: db.table('user_host_bindings'),
    devices: db.table('user_devices'),
    browsers: db.table('user_device_sessions'),
    organizations: db.table('user_organizations'),
    memberships: db.table('user_memberships'),
    roles: db.table('user_roles'),
    permissions: db.table('user_role_permissions'),
    assignments: db.table('user_organization_roles'),
    grants: db.table('user_member_grants'),
    revisions: db.table('user_revisions'),
  }
}

export type Tables = ReturnType<typeof tables>

export async function initialize(client: PoolClient, t: Tables, namespace: string) {
  // Different namespaces can create the same set of tables concurrently.
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [t.revisions + ':schema:1'])
  await client.query(authenticationSchema(t))
  await client.query(`
    CREATE TABLE IF NOT EXISTS ${t.revisions} (
      namespace text NOT NULL, domain text NOT NULL, revision bigint NOT NULL CHECK (revision >= 0),
      PRIMARY KEY (namespace,domain)
    );
  `)
  await client.query(identitySchema(t))
  await client.query(accessSchema(t))
  await client.query(`INSERT INTO ${t.revisions} (namespace,domain,revision)
    VALUES ($1,'identity',0),($1,'access',0) ON CONFLICT DO NOTHING`, [namespace])
}
