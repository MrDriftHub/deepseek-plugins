import { MarketError, MAX_ICON_BYTES, MAX_PACKAGE_BYTES, type MarketSkill, type PersonalSkill } from './contract.js'
import {
  blobDescriptor,
  digest,
  canRemovePublication,
  catalogId,
  installTarget,
  isPackage,
  isStoredInstallation,
  publicationKey,
  type InstallationInput,
  type InstallationRecord,
  type InstallReservation,
  type MarketRepository,
  type PublicationActor,
  type SkillIcon,
  type SkillPublish,
  type UsageObservation,
} from './store.js'
import { relativeSkillDirectory } from './ssh-skill-writer.js'
import { initializeMarket } from './sql-migration.js'
import {
  insertRelease,
  insertReceiptColumns,
  receipt,
  receiptColumns,
  receiptParams,
  receiptValues,
  safeNumber,
  transaction,
  type BusinessDatabase,
  type MarketTables,
  type SqlConnection,
  type StoredReceipt,
} from './sql-records.js'

interface ListingRow extends MarketSkill {
  publisherId: string
}

export class SqlSkillMarket implements MarketRepository {
  private readonly tables: MarketTables
  private readonly pending = new Set<Promise<unknown>>()
  private unregister?: () => void
  private closing?: Promise<void>

  private constructor(private readonly db: BusinessDatabase) {
    this.tables = {
      namespace: db.namespace,
      packages: db.table('skill_packages'),
      installs: db.table('skill_installations'),
    }
  }

  static async open(db: BusinessDatabase): Promise<SqlSkillMarket> {
    const store = new SqlSkillMarket(db)
    store.unregister = db.registerDrain(() => store.close())
    try {
      await store.write(client => initializeMarket(client, db, store.tables))
      return store
    } catch (error) {
      await store.close()
      throw error
    }
  }

  private run<T>(operation: () => Promise<T>): Promise<T> {
    if (this.closing) return Promise.reject(new MarketError('MARKET_CLOSED', 503))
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
    return this.run(() => transaction(this.db, op))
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
      ...(actor ? { canDelete: canRemovePublication({ publisherId }, actor) } : {}),
    }))
  }
  list(actor?: PublicationActor) {
    return this.read(client => this.listing(client, 'p.removed_at IS NULL', [], actor))
  }

  publish(input: SkillPublish): Promise<MarketSkill> {
    const { namespace, packages } = this.tables
    if (input.zip.byteLength > MAX_PACKAGE_BYTES || (input.icon && input.icon.bytes.byteLength > MAX_ICON_BYTES)) {
      return Promise.reject(new MarketError('PACKAGE_TOO_LARGE', 413))
    }
    const zip = Buffer.from(input.zip)
    const icon = input.icon && { type: input.icon.type, bytes: Buffer.from(input.icon.bytes) }
    const release = {
      name: input.name,
      description: input.description,
      publisherId: input.publisherId,
      filename: input.filename,
      createdAt: Date.now(),
      archive: blobDescriptor(zip),
      ...(icon ? { icon: { ...blobDescriptor(icon.bytes), type: icon.type } } : {}),
    }
    const key = publicationKey(release)
    const row = { ...release, id: catalogId('packages', key) }
    if (!isPackage(row)) return Promise.reject(new MarketError('INVALID_PACKAGE'))
    return this.write(async client => {
      await insertRelease(client, this.tables, row, zip, icon?.bytes, true)
      const result = await client.query<{ id: string; removed_at: unknown }>(
        `SELECT id,removed_at FROM ${packages} WHERE namespace=$1 AND publication_key=$2`,
        [namespace, key],
      )
      const saved = result.rows[0]
      if (!saved) throw new MarketError('MARKET_DATA_INVALID', 500)
      if (saved.removed_at !== null) throw new MarketError('PUBLICATION_REMOVED', 409)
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
    if (!row) throw new MarketError('NOT_FOUND', 404)
    if (!canRemovePublication(row, actor)) throw new MarketError('FORBIDDEN', 403)
    await this.write(async client => {
      const result = await client.query(
        `UPDATE ${packages} SET removed_at=$3 WHERE namespace=$1 AND id=$2
        AND publisher_id=$4 AND removed_at IS NULL`,
        [namespace, id, Date.now(), row.publisherId],
      )
      if (result.rowCount !== 1) throw new MarketError('NOT_FOUND', 404)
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
      if (row && digest(row.bytes) !== row.sha256) throw new MarketError('MARKET_DATA_INVALID', 500)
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
      if (digest(row.bytes) !== row.sha256) throw new MarketError('MARKET_DATA_INVALID', 500)
      return { type: row.type, bytes: row.bytes }
    })
  }

  private async activeTarget(client: SqlConnection, key: string): Promise<StoredReceipt | undefined> {
    const { namespace, installs } = this.tables
    const result = await client.query<StoredReceipt>(
      `SELECT ${receiptColumns} FROM ${installs} i
      WHERE i.namespace=$1 AND i.target_hash=$2 AND i.target_key=$3 AND i.status<>'removed' AND i.scope<>'global'`,
      [namespace, digest(key), key],
    )
    return result.rows[0] && receipt(result.rows[0])
  }
  private sameInstallation(input: InstallationInput, existing: InstallationRecord): void {
    if (existing.skillId !== input.skillId || existing.contentDigest !== input.contentDigest)
      throw new MarketError('INSTALL_CONFLICT', 409)
  }
  async verifyInstallationTarget(input: InstallationInput): Promise<void> {
    const existing = await this.read(client => this.activeTarget(client, installTarget(input)))
    if (existing) this.sameInstallation(input, existing)
  }
  reserveInstallation(
    input: InstallationInput,
    beforeNewReservation?: () => Promise<void>,
  ): Promise<InstallReservation> {
    const { namespace, packages, installs } = this.tables
    if (input.scope !== 'personal' && input.scope !== 'project')
      return Promise.reject(new MarketError('INVALID_INSTALLATION'))
    const key = installTarget(input)
    const row: InstallationRecord = {
      ...input,
      id: catalogId('installs', JSON.stringify([key, input.skillId])),
      createdAt: Date.now(),
      enabled: false,
      status: 'pending',
    }
    if (!isStoredInstallation(row)) return Promise.reject(new MarketError('INVALID_INSTALLATION'))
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
      if (!pkg) throw new MarketError('SKILL_NOT_FOUND', 404)
      if (pkg.name !== row.name || pkg.description !== row.description) throw new MarketError('INVALID_INSTALLATION')
      const existing = await this.activeTarget(client, key)
      if (existing) {
        this.sameInstallation(input, existing)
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
        receiptValues(namespace, row),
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
      if (!prior || prior.status === 'removed') throw new MarketError('INSTALL_NOT_FOUND', 404)
      if (prior.status === 'installed') return receipt(prior)
      const now = Date.now()
      const updated = await client.query<StoredReceipt>(
        `UPDATE ${installs} i SET status='installed',enabled=true,
        installed_at=$3,relative_path=$4 WHERE namespace=$1 AND id=$2 RETURNING ${receiptColumns}`,
        [namespace, id, now, relativeSkillDirectory(prior.name, true, prior.directory ?? '')],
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
      if (!existing) throw new MarketError('INSTALL_NOT_FOUND', 404)
      const result = await client.query<StoredReceipt>(
        `UPDATE ${installs} i SET enabled=$4,relative_path=$5
        WHERE namespace=$1 AND id=$2 AND user_id=$3 RETURNING ${receiptColumns}`,
        [namespace, id, userId, enabled, relativeSkillDirectory(existing.name, enabled)],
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
      if (result.rowCount !== 1) throw new MarketError('INSTALL_NOT_FOUND', 404)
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
          if (result.rowCount !== 1) throw new MarketError('INSTALL_NOT_FOUND', 404)
        })
      },
    }))
  }
}
