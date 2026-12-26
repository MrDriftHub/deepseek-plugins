import type { Tables } from '../database/iam-schema.js'

export function accessSchema(t: Tables) {
  return `
    CREATE TABLE IF NOT EXISTS ${t.roles} (
      namespace text NOT NULL, id uuid NOT NULL, name text NOT NULL, name_key text NOT NULL,
      created_by uuid, position integer NOT NULL, PRIMARY KEY (namespace,id), UNIQUE (namespace,name_key)
    );
    CREATE TABLE IF NOT EXISTS ${t.permissions} (
      namespace text NOT NULL, role_id uuid NOT NULL, permission_key text NOT NULL,
      position integer NOT NULL, delegate_position integer, author_id uuid,
      PRIMARY KEY (namespace,role_id,permission_key),
      FOREIGN KEY (namespace,role_id) REFERENCES ${t.roles} ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS ${t.assignments} (
      namespace text NOT NULL, organization_id uuid NOT NULL, role_id uuid NOT NULL, assigned_by uuid,
      position integer NOT NULL, PRIMARY KEY (namespace,organization_id,role_id),
      FOREIGN KEY (namespace,role_id) REFERENCES ${t.roles} ON DELETE CASCADE,
      FOREIGN KEY (namespace,organization_id) REFERENCES ${t.organizations} DEFERRABLE INITIALLY DEFERRED
    );
    CREATE INDEX IF NOT EXISTS user_roles_by_role ON ${t.assignments} (namespace,role_id);
    CREATE TABLE IF NOT EXISTS ${t.grants} (
      namespace text NOT NULL, organization_id uuid NOT NULL, role_id uuid NOT NULL,
      account_id uuid NOT NULL, actor_id uuid NOT NULL, action text NOT NULL,
      PRIMARY KEY (namespace,organization_id,role_id,account_id),
      FOREIGN KEY (namespace,organization_id,role_id) REFERENCES ${t.assignments} ON DELETE CASCADE
    )
  `
}
