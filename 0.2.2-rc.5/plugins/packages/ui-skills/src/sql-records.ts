import {
  digest,
  installTarget,
  publicationKey,
  type InstallationRecord,
  type PackageRecord,
  type StoredInstallation,
} from './store.js'
import { relativeSkillDirectory } from './ssh-skill-writer.js'

export interface SqlConnection {
  query<R = Record<string, unknown>>(sql: string, values?: unknown[]): Promise<{ rows: R[]; rowCount: number | null }>
}
interface SqlClient extends SqlConnection {
  release(discard?: boolean): void
  on(event: 'error', handler: () => void): void
  off(event: 'error', handler: () => void): void
}
interface SqlPool extends SqlConnection {
  connect(): Promise<SqlClient>
}
export interface BusinessDatabase {
  readonly namespace: string
  table(name: string): string
  ownedPool(): Promise<SqlPool>
  guardWrite(client: SqlClient): Promise<void>
  read<T>(operation: (pool: SqlPool) => Promise<T>): Promise<T>
  registerDrain(callback: () => Promise<void>): () => void
}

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

export function receiptValues(namespace: string, row: InstallationRecord | StoredInstallation): unknown[] {
  const enabled = row.enabled ?? false
  const target =
    row.scope === 'global' ? JSON.stringify(['global', row.id]) : installTarget({ ...row, scope: row.scope })
  const path =
    row.scope === 'global' || row.status === 'removed'
      ? null
      : relativeSkillDirectory(row.name, row.status === 'pending' || enabled, row.directory)
  return [
    namespace,
    row.id,
    row.skillId,
    row.userId,
    row.scope,
    target,
    digest(target),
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
  ignoreExisting: boolean,
): Promise<void> {
  await client.query(
    `INSERT INTO ${tables.packages}
    (namespace,id,publication_key,name,description,filename,publisher_id,created_at,removed_at,
      archive_bytes,archive_sha256,icon_bytes,icon_sha256,icon_type)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
    ${ignoreExisting ? 'ON CONFLICT (namespace,publication_key) DO NOTHING' : ''}`,
    [
      tables.namespace,
      row.id,
      publicationKey(row),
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

/** Executes mutable operations with the persistence provider's namespace ownership fence. */
export async function transaction<T>(
  database: BusinessDatabase,
  work: (client: SqlConnection) => Promise<T>,
): Promise<T> {
  const client = await (await database.ownedPool()).connect()
  let discard = false
  let committing = false
  const onError = () => {
    discard = true
  }
  client.on('error', onError)
  try {
    await client.query('BEGIN')
    await database.guardWrite(client)
    const result = await work(client)
    committing = true
    await client.query('COMMIT')
    return result
  } catch (error) {
    if (committing) discard = true
    try {
      await client.query('ROLLBACK')
    } catch {
      discard = true
    }
    throw error
  } finally {
    client.off('error', onError)
    client.release(discard)
  }
}
