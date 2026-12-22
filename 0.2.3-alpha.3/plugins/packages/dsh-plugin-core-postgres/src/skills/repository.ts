import type { PostgresDatabase } from '../database/index.js'
import type { MarketSkill, PersonalSkill, InstallationInput, InstallationRecord, InstallReservation,
  MarketRepository, PublicationActor, SkillIcon, SkillPublish, UsageObservation, SkillBindings } from '../contracts/skills.js'
import { createTables } from './schema.js'
import {
  insertRelease,
  insertReceiptColumns,
  receipt,
  receiptColumns,
  receiptParams,
  receiptValues,
  safeNumber,
  type MarketTables,
  type SqlConnection,
  type StoredReceipt,
} from './records.js'

interface ListingRow extends MarketSkill {
  publisherId: string
}

export class SqlSkillMarket implements MarketRepository {
  private readonly tables: MarketTables
  private readonly pending = new Set<Promise<unknown>>()
  private unregister?: () => void
  private closing?: Promise<void>

  private constructor(private readonly db: PostgresDatabase, private readonly rules: SkillBindings) {
    this.tables = {
      namespace: db.namespace,
      packages: db.table('skill_packages'),
      installs: db.table('skill_installations'),
    }
  }

  static async open(db: PostgresDatabase, rules: SkillBindings): Promise<SqlSkillMarket> {
    const store = new SqlSkillMarket(db, rules)
    store.unregister = db.registerDrain(() => store.close())
    try {
      await store.write(client => createTables(client, store.tables))
      return store
    } catch (error) {
      await store.close()
      throw error
    }
  }

  private run<T>(operation: () => Promise<T>): Promise<T> {
    if (this.closing) return Promise.reject(this.rules.error('MARKET_CLOSED', 503))
    const task = operation()
    this.pending.add(task)
    return task.finally(() => {
      this.pending.delete(task)
    })
  }
  private read<T>(op: (client: SqlConnection) => Promise<T>) {
    return this.run(() => this.db.read(op))
  }
  private write<T>(op: (client: SqlConnection) => Promise<T>) {
    return this.run(() => this.db.transaction(op))
  }
  close(): Promise<void> {
    this.unregister?.()
    return (this.closing ??= Promise.allSettled([...this.pending]).then(() => {}))
  }

  private async listing(
    client: SqlConnection,
    filter: string,
    args: unknown[],
    actor?: PublicationActor,
  ): Promise<MarketSkill[]> {
    const { namespace, packages, installs } = this.tables
    const { rows } = await client.query<ListingRow>(
      `SELECT p.id,p.name,p.description,p.publisher_id AS "publisherId",
      (p.icon_type IS NOT NULL) AS "hasIcon",p.install_count AS downloads,
      (p.historical_uses + COALESCE((SELECT sum(i.use_count) FROM ${installs} i
        WHERE i.namespace=p.namespace AND i.skill_id=p.id),0)) AS uses
      FROM ${packages} p WHERE p.namespace=$1 AND ${filter} ORDER BY p.created_at DESC,p.id`,
      [namespace, ...args],
    )
    return rows.map(({ publisherId, downloads, uses, ...row }) => ({
      ...row,
      downloads: safeNumber(downloads),
      uses: safeNumber(uses),
      ...(actor ? { canDelete: this.rules.canRemovePublication({ publisherId }, actor) } : {}),
    }))
  }
  list(actor?: PublicationActor) {
    return this.read(client => this.listing(client, 'p.removed_at IS NULL', [], actor))
  }

  async publish(input: SkillPublish): Promise<MarketSkill> {
    const { namespace, packages } = this.tables
    const zip = Buffer.from(input.zip)
    const icon = input.icon && { type: input.icon.type, bytes: Buffer.from(input.icon.bytes) }
    const row = this.rules.createRelease({ ...input, zip, icon })
    const key = this.rules.publicationKey(row)
    return this.write(async client => {
      await insertRelease(client, this.tables, row, zip, icon?.bytes, key)
      const result = await client.query<{ id: string; removed_at: unknown }>(
        `SELECT id,removed_at FROM ${packages} WHERE namespace=$1 AND publication_key=$2`,
        [namespace, key],
      )
      const saved = result.rows[0]
      if (!saved) throw this.rules.error('MARKET_DATA_INVALID', 500)
      if (saved.removed_at !== null) throw this.rules.error('PUBLICATION_REMOVED', 409)
      return (await this.listing(client, 'p.id=$2', [saved.id]))[0]
    })
  }

  async removePublication(id: string, authorize: () => Promise<PublicationActor>): Promise<void> {
    const { namespace, packages } = this.tables
    const row = await this.read(
      async client =>
        (
          await client.query<{ publisherId: string }>(
            `SELECT publisher_id AS "publisherId" FROM ${packages} WHERE namespace=$1 AND id=$2 AND removed_at IS NULL`,
            [namespace, id],
          )
        ).rows[0],
    )
    const actor = await authorize()
    if (!row) throw this.rules.error('NOT_FOUND', 404)
    if (!this.rules.canRemovePublication(row, actor)) throw this.rules.error('FORBIDDEN', 403)
    await this.write(async client => {
      const result = await client.query(
        `UPDATE ${packages} SET removed_at=$3 WHERE namespace=$1 AND id=$2
        AND publisher_id=$4 AND removed_at IS NULL`,
        [namespace, id, Date.now(), row.publisherId],
      )
      if (result.rowCount !== 1) throw this.rules.error('NOT_FOUND', 404)
    })
  }

  private archive(id: string, published: boolean): Promise<Uint8Array | undefined> {
    const { namespace, packages } = this.tables
    return this.read(async client => {
      const { rows } = await client.query<{ bytes: Buffer; sha256: string }>(
        `SELECT archive_bytes AS bytes,archive_sha256 AS sha256
        FROM ${packages} WHERE namespace=$1 AND id=$2 ${published ? 'AND removed_at IS NULL' : ''}`,
        [namespace, id],
      )
      const row = rows[0]
      if (row && this.rules.digest(row.bytes) !== row.sha256) throw this.rules.error('MARKET_DATA_INVALID', 500)
      return row?.bytes
    })
  }
  readArchive(id: string) {
    return this.archive(id, false)
  }
  readPublishedArchive(id: string) {
    return this.archive(id, true)
  }
  readIcon(id: string, accountId?: string): Promise<SkillIcon | undefined> {
    const { namespace, packages, installs } = this.tables
    return this.read(async client => {
      const { rows } = await client.query<SkillIcon & { sha256: string }>(
        `SELECT p.icon_type AS type,p.icon_bytes AS bytes,p.icon_sha256 AS sha256 FROM ${packages} p
      WHERE p.namespace=$1 AND p.id=$2 AND p.icon_type IS NOT NULL AND (p.removed_at IS NULL OR EXISTS (
        SELECT 1 FROM ${installs} i WHERE i.namespace=p.namespace AND i.skill_id=p.id AND i.user_id=$3
        AND i.scope='personal' AND i.status='installed'))`,
        [namespace, id, accountId ?? null],
      )
      const row = rows[0]
      if (!row) return
      if (this.rules.digest(row.bytes) !== row.sha256) throw this.rules.error('MARKET_DATA_INVALID', 500)
      return { type: row.type, bytes: row.bytes }
    })
  }

  private async activeTarget(client: SqlConnection, key: string): Promise<StoredReceipt | undefined> {
    const { namespace, installs } = this.tables
    const result = await client.query<StoredReceipt>(
      `SELECT ${receiptColumns} FROM ${installs} i
      WHERE i.namespace=$1 AND i.target_hash=$2 AND i.target_key=$3 AND i.status<>'removed' AND i.scope<>'global'`,
      [namespace, this.rules.digest(key), key],
    )
    return result.rows[0] && receipt(result.rows[0])
  }
  async verifyInstallationTarget(input: InstallationInput): Promise<void> {
    const existing = await this.read(client => this.activeTarget(client, this.rules.installTarget(input)))
    if (existing) this.rules.checkInstallation(input, existing)
  }
  async reserveInstallation(
    input: InstallationInput,
    beforeNewReservation?: () => Promise<void>,
  ): Promise<InstallReservation> {
    const { namespace, packages, installs } = this.tables
    const row = this.rules.createInstallation(input)
    const key = this.rules.installTarget(row)
    return this.write(async client => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        JSON.stringify(['skill-install', namespace, key]),
      ])
      const pkg = (
        await client.query<{ name: string; description: string }>(
          `SELECT name,description FROM ${packages}
        WHERE namespace=$1 AND id=$2 AND removed_at IS NULL FOR SHARE`,
          [namespace, input.skillId],
        )
      ).rows[0]
      if (!pkg) throw this.rules.error('SKILL_NOT_FOUND', 404)
      if (pkg.name !== row.name || pkg.description !== row.description) throw this.rules.error('INVALID_INSTALLATION')
      const existing = await this.activeTarget(client, key)
      if (existing) {
        this.rules.checkInstallation(input, existing)
        return { status: existing.status === 'installed' ? 'installed' : 'resume', installation: existing }
      }
      // Older releases may have used a different receipt id for this same package and destination.
      const previous = await client.query<{ id: string }>(
        `SELECT id FROM ${installs} WHERE namespace=$1 AND target_key=$2
        AND skill_id=$3 AND status='removed' ORDER BY created_at DESC,id LIMIT 1`,
        [namespace, key, row.skillId],
      )
      if (previous.rows[0]) row.id = previous.rows[0].id
      await beforeNewReservation?.()
      const result = await client.query<{ installed_at: string | null }>(
        `INSERT INTO ${installs} (${insertReceiptColumns})
        VALUES (${receiptParams}) ON CONFLICT (namespace,id) DO UPDATE SET status='pending',enabled=false,
        relative_path=EXCLUDED.relative_path,created_at=EXCLUDED.created_at,files=EXCLUDED.files
        RETURNING installed_at`,
        receiptValues(namespace, row, this.rules),
      )
      if (result.rows[0].installed_at != null) row.installedAt = safeNumber(result.rows[0].installed_at)
      return { status: 'new', installation: row }
    })
  }
  completeInstallation(id: string): Promise<InstallationRecord> {
    const { namespace, packages, installs } = this.tables
    return this.write(async client => {
      const prior = (
        await client.query<StoredReceipt>(
          `SELECT ${receiptColumns} FROM ${installs} i
        WHERE namespace=$1 AND id=$2 FOR UPDATE`,
          [namespace, id],
        )
      ).rows[0]
      if (!prior || prior.status === 'removed') throw this.rules.error('INSTALL_NOT_FOUND', 404)
      if (prior.status === 'installed') return receipt(prior)
      const now = Date.now()
      const updated = await client.query<StoredReceipt>(
        `UPDATE ${installs} i SET status='installed',enabled=true,
        installed_at=$3,relative_path=$4 WHERE namespace=$1 AND id=$2 RETURNING ${receiptColumns}`,
        [namespace, id, now, this.rules.relativeSkillDirectory(prior.name, true, prior.directory ?? '')],
      )
      if (prior.installedAt == null)
        await client.query(
          `UPDATE ${packages} SET install_count=install_count+1
        WHERE namespace=$1 AND id=$2`,
          [namespace, prior.skillId],
        )
      return receipt(updated.rows[0])
    })
  }

  private async receipts(client: SqlConnection, condition: string, args: unknown[]): Promise<StoredReceipt[]> {
    const { namespace, installs } = this.tables
    const result = await client.query<StoredReceipt>(
      `SELECT ${receiptColumns} FROM ${installs} i
      WHERE i.namespace=$1 AND i.status='installed' AND ${condition}`,
      [namespace, ...args],
    )
    return result.rows.map(receipt)
  }
  installations(userId: string) {
    return this.read(client => this.receipts(client, "i.user_id=$2 AND i.scope IN ('personal','project')", [userId]))
  }
  installation(userId: string, id: string) {
    return this.read(
      async client =>
        (
          await this.receipts(client, "i.user_id=$2 AND i.id=$3 AND i.scope IN ('personal','project')", [userId, id])
        )[0],
    )
  }
  listPersonal(userId: string): Promise<PersonalSkill[]> {
    const { namespace, packages, installs } = this.tables
    return this.read(async client => {
      const { rows } = await client.query<PersonalSkill & { files: InstallationRecord['files']; installedAt: number }>(
        `SELECT i.id,i.skill_id AS "skillId",i.name,
        i.description,p.icon_type IS NOT NULL AS "hasIcon",i.enabled,i.installed_at AS "installedAt",
        i.use_count AS uses,i.files FROM ${installs} i JOIN ${packages} p ON (p.namespace,p.id)=(i.namespace,i.skill_id)
        WHERE i.namespace=$1 AND i.user_id=$2 AND i.scope='personal' AND i.status='installed'
        ORDER BY i.installed_at DESC,i.name`,
        [namespace, userId],
      )
      return rows.map(({ uses, installedAt, files, ...row }) => ({
        ...row,
        uses: safeNumber(uses),
        installedAt: safeNumber(installedAt),
        ...(files ? { fileCount: files.length, bytes: files.reduce((sum, f) => sum + f.size, 0) } : {}),
      }))
    })
  }
  setInstallationEnabled(userId: string, id: string, enabled: boolean): Promise<InstallationRecord> {
    const { namespace, installs } = this.tables
    return this.write(async client => {
      const existing = (
        await this.receipts(client, "i.user_id=$2 AND i.id=$3 AND i.scope='personal' FOR UPDATE", [userId, id])
      )[0]
      if (!existing) throw this.rules.error('INSTALL_NOT_FOUND', 404)
      const result = await client.query<StoredReceipt>(
        `UPDATE ${installs} i SET enabled=$4,relative_path=$5
        WHERE namespace=$1 AND id=$2 AND user_id=$3 RETURNING ${receiptColumns}`,
        [namespace, id, userId, enabled, this.rules.relativeSkillDirectory(existing.name, enabled)],
      )
      return receipt(result.rows[0])
    })
  }
  async removeInstallation(userId: string, id: string): Promise<void> {
    const { namespace, installs } = this.tables
    await this.write(async client => {
      const result = await client.query(
        `UPDATE ${installs} SET status='removed',enabled=false,relative_path=NULL
        WHERE namespace=$1 AND id=$2 AND user_id=$3 AND scope='personal' AND status<>'pending'`,
        [namespace, id, userId],
      )
      if (result.rowCount !== 1) throw this.rules.error('INSTALL_NOT_FOUND', 404)
    })
  }
  async observeUsage(userId: string, name: string): Promise<UsageObservation[]> {
    const { namespace, installs } = this.tables
    const rows = await this.read(client =>
      this.receipts(client, 'i.user_id=$2 AND i.name=$3 AND i.enabled', [userId, name]),
    )
    return rows.map(installation => ({
      installation,
      record: async () => {
        // Each callback confirms a successful invocation. Never replay a write with an unknown outcome.
        await this.write(async client => {
          const result = await client.query(
            `UPDATE ${installs} SET use_count=use_count+1 WHERE namespace=$1 AND id=$2
          AND user_id=$3 AND skill_id=$4`,
            [namespace, installation.id, userId, installation.skillId],
          )
          if (result.rowCount !== 1) throw this.rules.error('INSTALL_NOT_FOUND', 404)
        })
      },
    }))
  }
}
