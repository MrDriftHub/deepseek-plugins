import type { Tables } from '../database/iam-schema.js'

export function authenticationSchema(t: Tables) {
  return `
    CREATE TABLE IF NOT EXISTS ${t.accounts} (
      namespace text NOT NULL, id uuid NOT NULL, username text NOT NULL, display_name text NOT NULL,
      created_at bigint NOT NULL, disabled boolean NOT NULL, settings_access boolean NOT NULL,
      role text NOT NULL CHECK (role IN ('admin','member')),
      approval text NOT NULL CHECK (approval IN ('pending','approved','rejected')),
      version bigint NOT NULL CHECK (version > 0), reviewed_at bigint,
      PRIMARY KEY (namespace,id), UNIQUE (namespace,username)
    );
    CREATE TABLE IF NOT EXISTS ${t.credentials} (
      namespace text NOT NULL, account_id uuid NOT NULL, version bigint NOT NULL CHECK (version > 0),
      algorithm text NOT NULL, salt text NOT NULL, digest text NOT NULL,
      PRIMARY KEY (namespace,account_id),
      FOREIGN KEY (namespace,account_id) REFERENCES ${t.accounts} ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS ${t.deletions} (
      namespace text NOT NULL, id uuid NOT NULL, version bigint NOT NULL CHECK (version >= 3),
      PRIMARY KEY (namespace,id)
    );
    CREATE TABLE IF NOT EXISTS ${t.sessions} (
      namespace text NOT NULL, token_hash text NOT NULL CHECK (token_hash ~ '^[0-9a-f]{64}$'),
      id uuid NOT NULL, account_id uuid NOT NULL, credential_version bigint NOT NULL,
      authorization_version bigint NOT NULL, created_at bigint NOT NULL, expires_at bigint NOT NULL,
      desktop_browser boolean NOT NULL, CHECK (expires_at > created_at),
      PRIMARY KEY (namespace,token_hash), UNIQUE (namespace,id),
      FOREIGN KEY (namespace,account_id) REFERENCES ${t.accounts} ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS user_sessions_account ON ${t.sessions} (namespace,account_id);
    CREATE TABLE IF NOT EXISTS ${t.bindings} (
      namespace text PRIMARY KEY, user_id uuid NOT NULL, bound_at bigint NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ${t.devices} (
      namespace text NOT NULL, token_hash text NOT NULL CHECK (token_hash ~ '^[0-9a-f]{64}$'),
      device_id uuid NOT NULL, session_id uuid NOT NULL, PRIMARY KEY (namespace,token_hash)
    );
    CREATE TABLE IF NOT EXISTS ${t.browsers} (
      namespace text NOT NULL, token_hash text NOT NULL, session_id uuid NOT NULL, position integer NOT NULL,
      PRIMARY KEY (namespace,token_hash,session_id),
      FOREIGN KEY (namespace,token_hash) REFERENCES ${t.devices} ON DELETE CASCADE
    );
  `
}
