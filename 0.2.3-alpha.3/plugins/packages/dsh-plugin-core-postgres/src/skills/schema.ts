import type { MarketTables, SqlConnection } from './records.js'

export async function createTables(client: SqlConnection, tables: MarketTables): Promise<void> {
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [tables.packages + ':initialize'])
  await client.query(`CREATE TABLE IF NOT EXISTS ${tables.packages} (
    namespace text NOT NULL, id uuid NOT NULL, publication_key text NOT NULL, name text NOT NULL,
    description text NOT NULL,filename text NOT NULL,publisher_id uuid NOT NULL,created_at bigint NOT NULL,
    removed_at bigint,archive_bytes bytea NOT NULL,archive_sha256 text NOT NULL,icon_bytes bytea,
    icon_sha256 text,icon_type text,install_count bigint NOT NULL DEFAULT 0 CHECK (install_count>=0),
    historical_uses bigint NOT NULL DEFAULT 0 CHECK (historical_uses>=0),
    PRIMARY KEY(namespace,id),UNIQUE(namespace,publication_key),
    CHECK ((icon_bytes IS NULL)=(icon_type IS NULL) AND (icon_bytes IS NULL)=(icon_sha256 IS NULL)))`)
  await client.query(`CREATE TABLE IF NOT EXISTS ${tables.installs} (
    namespace text NOT NULL,id uuid NOT NULL,skill_id uuid NOT NULL,user_id uuid NOT NULL,
    scope text NOT NULL CHECK (scope IN ('global','personal','project')),target_key text NOT NULL,target_hash text NOT NULL,
    name text NOT NULL,description text NOT NULL,project_id text,workspace_id text,directory text,
    relative_path text,when_to_use text,invocation jsonb NOT NULL,content_digest text NOT NULL,files jsonb,
    status text NOT NULL CHECK (status IN ('pending','installed','removed')),enabled boolean NOT NULL,
    created_at bigint NOT NULL,installed_at bigint,use_count bigint NOT NULL DEFAULT 0 CHECK (use_count>=0),
    PRIMARY KEY(namespace,id),FOREIGN KEY(namespace,skill_id) REFERENCES ${tables.packages}(namespace,id))`)
  await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS skill_installations_target ON ${tables.installs}(namespace,target_hash)
    WHERE status<>'removed' AND scope<>'global'`)
  await client.query(`CREATE INDEX IF NOT EXISTS skill_installations_account ON ${tables.installs}(namespace,user_id,name)
    WHERE status='installed'`)
  await client.query(`CREATE INDEX IF NOT EXISTS skill_installations_package ON ${tables.installs}(namespace,skill_id)`)
}

