import type { InstallationRecord, PackageRecord, SkillBindings } from '../contracts/skills.js'
import type { PoolClient } from 'pg'
export type SqlConnection = Pick<PoolClient, 'query'>

export type MarketTables = { packages: string; installs: string; namespace: string }

export type StoredReceipt = InstallationRecord & { uses: number }

/** Decode times stored as milliseconds; keep counters exact inside PostgreSQL. */
export function safeNumber(value: string | number): number {
  const count = Number(value)
  if (!Number.isSafeInteger(count) || count < 0) throw new Error('Invalid skill catalogue number')
  return count
}

export function receipt(row: StoredReceipt): StoredReceipt {
  return {
    ...row,
    installedAt: row.installedAt == null ? undefined : safeNumber(row.installedAt),
    createdAt: safeNumber(row.createdAt),
    uses: safeNumber(row.uses),
    projectId: row.projectId ?? undefined,
    workspaceId: row.workspaceId ?? undefined,
    directory: row.directory ?? undefined,
    relativePath: row.relativePath ?? undefined,
    files: row.files ?? undefined,
    whenToUse: row.whenToUse ?? undefined,
  }
}

export const receiptColumns = `i.id, i.skill_id AS "skillId", i.user_id AS "userId", i.scope, i.name, i.description,
  i.project_id AS "projectId", i.workspace_id AS "workspaceId", i.directory, i.relative_path AS "relativePath",
  i.when_to_use AS "whenToUse", i.invocation, i.content_digest AS "contentDigest", i.files, i.status, i.enabled,
  i.created_at AS "createdAt", i.installed_at AS "installedAt", i.use_count AS uses`

export function receiptValues(namespace: string, row: InstallationRecord, rules: SkillBindings): unknown[] {
  const enabled = row.enabled ?? false
  const target =
    rules.installTarget(row)
  const path =
    row.status === 'removed'
      ? null
      : rules.relativeSkillDirectory(row.name, row.status === 'pending' || enabled, row.directory)
  return [
    namespace,
    row.id,
    row.skillId,
    row.userId,
    row.scope,
    target,
    rules.digest(target),
    row.name,
    row.description,
    row.projectId ?? null,
    row.workspaceId ?? null,
    row.directory ?? null,
    path,
    row.whenToUse ?? null,
    JSON.stringify(row.invocation),
    row.contentDigest,
    row.files ? JSON.stringify(row.files) : null,
    row.status,
    enabled,
    row.createdAt,
    row.installedAt ?? null,
  ]
}
export const insertReceiptColumns = `namespace,id,skill_id,user_id,scope,target_key,target_hash,name,description,
  project_id,workspace_id,directory,relative_path,when_to_use,invocation,content_digest,files,status,enabled,created_at,installed_at`
export const receiptParams = Array.from({ length: 21 }, (_, i) => '$' + (i + 1)).join(',')

export async function insertRelease(
  client: SqlConnection,
  tables: MarketTables,
  row: PackageRecord,
  archive: Uint8Array,
  icon: Uint8Array | undefined,
  key: string,
): Promise<void> {
  await client.query(
    `INSERT INTO ${tables.packages}
    (namespace,id,publication_key,name,description,filename,publisher_id,created_at,removed_at,
      archive_bytes,archive_sha256,icon_bytes,icon_sha256,icon_type)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
    ON CONFLICT (namespace,publication_key) DO NOTHING`,
    [
      tables.namespace,
      row.id,
      key,
      row.name,
      row.description,
      row.filename,
      row.publisherId,
      row.createdAt,
      row.removedAt ?? null,
      Buffer.from(archive),
      row.archive.sha256,
      icon ? Buffer.from(icon) : null,
      row.icon?.sha256 ?? null,
      row.icon?.type ?? null,
    ],
  )
}

