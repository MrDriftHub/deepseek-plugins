import type { Tables } from '../database/iam-schema.js'

export function identitySchema(t: Tables) {
  return `
    CREATE TABLE IF NOT EXISTS ${t.organizations} (
      namespace text NOT NULL, id uuid NOT NULL, parent_id uuid, name text NOT NULL, name_key text NOT NULL,
      position integer NOT NULL, PRIMARY KEY (namespace,id),
      FOREIGN KEY (namespace,parent_id) REFERENCES ${t.organizations} DEFERRABLE INITIALLY DEFERRED
    );
    CREATE UNIQUE INDEX IF NOT EXISTS user_sibling_name
      ON ${t.organizations} (namespace,coalesce(parent_id::text,''),name_key);
    CREATE TABLE IF NOT EXISTS ${t.memberships} (
      namespace text NOT NULL, organization_id uuid NOT NULL, account_id text NOT NULL, position integer NOT NULL,
      PRIMARY KEY (namespace,organization_id,account_id),
      FOREIGN KEY (namespace,organization_id) REFERENCES ${t.organizations} ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS user_membership_account ON ${t.memberships} (namespace,account_id);
  `
}
