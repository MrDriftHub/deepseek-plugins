import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { KvFacet, KvUnit, KvUnitDescriptor } from '@deepseek-ai/dsh-storage'
import { MarketError, MAX_ICON_BYTES, MAX_PACKAGE_BYTES, object, skillId } from './contract.js'
import type { MarketSkill, PersonalSkill } from './contract.js'

interface BlobDescriptor { size: number; sha256: string }
export interface PackageRecord {
  id: string
  name: string
  description: string
  filename: string
  publisherId: string
  createdAt: number
  removedAt?: number
  archive: BlobDescriptor
  icon?: BlobDescriptor & { type: string }
}

export interface SkillIcon { type: string; bytes: Uint8Array }

export interface SkillPublish {
  name: string
  description: string
  filename: string
  publisherId: string
  zip: Uint8Array
  icon?: SkillIcon
}

export interface SkillPackage extends SkillPublish, MarketSkill {
  createdAt: number
  sha256: string
}

export interface PublicationActor {
  readonly accountId: string
  readonly canPublish: boolean
  readonly admin: boolean
}

export interface InstallationInput {
  scope: 'project' | 'personal'
  projectId?: string
  workspaceId?: string
  directory?: string
  skillId: string
  userId: string
  name: string
  description: string
  whenToUse?: string
  invocation: { modelInvocable: boolean; userInvocable: boolean }
  contentDigest: string
  files?: readonly InstallationFile[]
}

export interface InstallationFile { path: string; size: number }

export interface InstallationRecord extends InstallationInput {
  id: string
  status: 'pending' | 'installed' | 'removed'
  /** Location relative to the account home. Present for SQL-managed live copies. */
  relativePath?: string
  enabled: boolean
  createdAt: number
  /** Most recent successful file publication. Pending reinstallations retain the prior timestamp. */
  installedAt?: number
}

export type StoredInstallation = Omit<InstallationRecord, 'scope' | 'enabled'> & {
  scope: InstallationRecord['scope'] | 'global'
  enabled?: boolean
}
interface InstallationUsage { installationId: string; userId: string; skillId: string; usedAt: number }
type StoredUsage = string | InstallationUsage
export interface UsageObservation {
  readonly installation: Readonly<InstallationRecord>
  record(eventId: string): Promise<void>
}

export interface InstallReservation {
  status: 'new' | 'resume' | 'installed'
  installation: InstallationRecord
}

const CATALOG: KvUnitDescriptor = {
  name: 'skill_marketplace', version: 1, tables: ['packages', 'installs', 'usage'], hasGlobal: false, layout: 'per-record',
}
const CHUNK_BYTES = 128 * 1024
const SHA256 = /^[a-f0-9]{64}$/
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const ICON_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])

export function digest(input: Uint8Array | string): string {
  return createHash('sha256').update(input).digest('hex')
}

export function binaryUnit(row: PackageRecord, artifact: 'archive' | 'icon'): KvUnitDescriptor {
  // Reuse staged chunks if publishing was interrupted before catalog commit.
  const name = `skill_${artifact}_${digest(publicationKey(row))}`
  return { name, version: 1, tables: ['chunks'], hasGlobal: false, layout: 'per-record' }
}

export function blobDescriptor(bytes: Uint8Array): BlobDescriptor {
  return { size: bytes.byteLength, sha256: digest(bytes) }
}

function boundedText(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && Buffer.byteLength(value) <= limit && !value.includes('\0')
}

function validName(value: unknown): value is string {
  return boundedText(value, 128) && SKILL_NAME.test(value)
}

function validFilename(value: unknown): value is string {
  return boundedText(value, 256) && !/[\\/\r\n]/.test(value) && /\.zip$/i.test(value)
}

function isBlob(value: unknown, maximum: number): value is BlobDescriptor & Record<string, unknown> {
  return object(value) && typeof value.size === 'number' && Number.isSafeInteger(value.size)
    && value.size > 0 && value.size <= maximum && typeof value.sha256 === 'string' && SHA256.test(value.sha256)
}

export function isPackage(value: unknown): value is PackageRecord {
  if (!object(value) || !skillId(value.id) || !skillId(value.publisherId) || !validName(value.name)
    || !boundedText(value.description, 16 * 1024) || !validFilename(value.filename)
    || !timestamp(value.createdAt) || (value.removedAt !== undefined && !timestamp(value.removedAt))
    || !isBlob(value.archive, MAX_PACKAGE_BYTES)) return false
  return value.icon === undefined || (isBlob(value.icon, MAX_ICON_BYTES) && typeof value.icon.type === 'string' && ICON_TYPES.has(value.icon.type))
}

export function isStoredInstallation(value: unknown): value is StoredInstallation {
  if (!object(value) || !skillId(value.id) || !skillId(value.skillId) || !skillId(value.userId)
    || !validName(value.name) || !boundedText(value.description, 16 * 1024)
    || (value.whenToUse !== undefined && !boundedText(value.whenToUse, 16 * 1024))
    || !object(value.invocation) || typeof value.invocation.modelInvocable !== 'boolean' || typeof value.invocation.userInvocable !== 'boolean'
    || typeof value.contentDigest !== 'string' || !SHA256.test(value.contentDigest)
    || !timestamp(value.createdAt) || (value.status !== 'pending' && value.status !== 'installed' && value.status !== 'removed')
    || (value.enabled !== undefined && typeof value.enabled !== 'boolean')
    || (value.installedAt !== undefined && !timestamp(value.installedAt))
    || (value.files !== undefined && !validFiles(value.files))) return false
  if (value.scope === 'project') return boundedText(value.projectId, 256) && boundedText(value.workspaceId, 256)
    && (value.directory === '' || boundedText(value.directory, 2048))
  return (value.scope === 'personal' || value.scope === 'global')
    && value.projectId === undefined && value.workspaceId === undefined && value.directory === undefined
}

function validFiles(value: unknown): value is InstallationFile[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 256) return false
  const names = new Set<string>()
  let bytes = 0
  for (const file of value) {
    if (!object(file) || typeof file.path !== 'string' || file.path.length > 360
      || file.path.split('/').some(part => !part || part === '.' || part === '..' || /[\\\x00-\x1f]/u.test(part))
      || typeof file.size !== 'number' || !Number.isSafeInteger(file.size) || file.size < 0 || file.size > 24 * 1024 * 1024
      || names.has(file.path)) return false
    names.add(file.path)
    bytes += file.size
    if (bytes > 24 * 1024 * 1024) return false
  }
  return names.has('SKILL.md')
}

function timestamp(value: unknown): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function receivedDownload(row: StoredInstallation | undefined): boolean {
  return row !== undefined && (row.installedAt !== undefined || row.status === 'installed')
}

export function normalizeInstallation(row: StoredInstallation): InstallationRecord {
  if (row.scope === 'global') invalidData()
  return {
    ...row, scope: row.scope, enabled: row.enabled ?? (row.status === 'installed'),
    ...(row.installedAt === undefined && row.status === 'installed' ? { installedAt: row.createdAt } : {}),
  }
}

function invalidData(): never {
  throw new MarketError('MARKET_DATA_INVALID', 500)
}

export function installTarget(input: InstallationInput): string {
  switch (input.scope) {
    case 'project': return JSON.stringify([input.scope, input.userId, input.workspaceId, input.directory, input.name])
    case 'personal': return JSON.stringify([input.scope, input.userId, input.name])
  }
}

export function publicationKey(row: Pick<PackageRecord, 'publisherId' | 'name' | 'archive' | 'icon'>): string {
  return JSON.stringify([row.publisherId, row.name, row.archive.sha256, row.icon?.sha256, row.icon?.type])
}

export function canRemovePublication(row: Pick<PackageRecord, 'publisherId'>, actor: PublicationActor): boolean {
  return actor.canPublish && (actor.admin || actor.accountId === row.publisherId)
}

/** Stable UUIDv8 identity for an immutable release or a single installation destination. */
export function catalogId(table: 'packages' | 'installs', key: string): string {
  const hex = digest(JSON.stringify([table, key]))
  const variant = ((Number.parseInt(hex[16]!, 16) & 3) | 8).toString(16)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

function increment(counts: Map<string, number>, id: string): void {
  counts.set(id, (counts.get(id) ?? 0) + 1)
}

async function writeBlob(unit: KvUnit, bytes: Buffer): Promise<void> {
  for (let offset = 0; offset < bytes.length; offset += CHUNK_BYTES) {
    const chunk = bytes.subarray(offset, offset + CHUNK_BYTES)
    await unit.putRecord('chunks', String(offset / CHUNK_BYTES), chunk.toString('base64'))
  }
}

export function readBlob(rows: Record<string, unknown> | undefined, blob: BlobDescriptor): Uint8Array {
  const count = Math.ceil(blob.size / CHUNK_BYTES)
  if (!rows || Object.keys(rows).length !== count) invalidData()
  const bytes = Buffer.alloc(blob.size)
  for (let i = 0; i < count; i++) {
    const raw = rows[String(i)]
    const length = Math.min(CHUNK_BYTES, blob.size - i * CHUNK_BYTES)
    if (typeof raw !== 'string' || raw.length !== 4 * Math.ceil(length / 3)) invalidData()
    const chunk = Buffer.from(raw, 'base64')
    if (chunk.length !== length || chunk.toString('base64') !== raw) invalidData()
    chunk.copy(bytes, i * CHUNK_BYTES)
  }
  if (digest(bytes) !== blob.sha256) invalidData()
  return bytes
}

/** Single platform writer backed by the selected database's KV facet. Counts are projections of durable receipts. */
export class SkillMarketStore {
  private readonly packages = new Map<string, PackageRecord>()
  private readonly publications = new Map<string, string>()
  private readonly installs = new Map<string, InstallationRecord>()
  private readonly targets = new Map<string, string>()
  private readonly events = new Map<string, StoredUsage>()
  private readonly downloads = new Map<string, number>()
  private readonly uses = new Map<string, number>()
  private readonly personalUses = new Map<string, number>()
  private readonly uncertainRecords = new Set<string>()
  private readonly uncertainTargets = new Map<string, string>()
  private tail: Promise<void> = Promise.resolve()
  private closing: Promise<void> | undefined

  private constructor(private readonly kv: KvFacet, private readonly catalog: KvUnit) {}

  /** Open the platform catalog once and reconstruct statistics from its committed records. */
  static async open(kv: KvFacet): Promise<SkillMarketStore> {
    const catalog = await kv.open(CATALOG)
    const store = new SkillMarketStore(kv, catalog)
    try {
      const { tables } = await catalog.loadAll()
      for (const [id, row] of Object.entries(tables.packages ?? {})) {
        if (!isPackage(row) || id !== row.id || store.publications.has(publicationKey(row))) invalidData()
        store.rememberPackage(row)
      }
      for (const [id, row] of Object.entries(tables.installs ?? {})) {
        if (!isStoredInstallation(row) || id !== row.id || store.packages.get(row.skillId)?.name !== row.name) invalidData()
        // Old public installations contribute only to historical download totals.
        if (row.scope === 'global') {
          if (row.status === 'installed') increment(store.downloads, row.skillId)
          continue
        }
        const installation = normalizeInstallation(row)
        if (installation.status !== 'removed' && store.targets.has(installTarget(installation))) invalidData()
        store.rememberInstallation(installation)
      }
      for (const [key, row] of Object.entries(tables.usage ?? {})) {
        if (!SHA256.test(key)) invalidData()
        store.rememberUsage(key, store.validateUsage(row))
      }
      return store
    } catch (error) {
      await catalog.close()
      throw error
    }
  }

  private queue<T>(operation: () => T | Promise<T>): Promise<T> {
    if (this.closing) return Promise.reject(new MarketError('MARKET_CLOSED', 503))
    const result = this.tail.then(operation)
    this.tail = result.then(() => {}, () => {})
    return result
  }

  private async readUncertainRecord(table: 'packages' | 'installs', id: string): Promise<unknown> {
    if (!this.uncertainRecords.has(id)) return undefined
    const { tables } = await this.catalog.loadAll()
    const row = tables[table]?.[id]
    if (row !== undefined && !(table === 'packages' ? isPackage(row) : isStoredInstallation(row))) invalidData()
    this.uncertainRecords.delete(id)
    return row
  }

  private async putCatalogRecord(table: 'packages' | 'installs', row: PackageRecord | InstallationRecord): Promise<void> {
    try { await this.catalog.putRecord(table, row.id, row) }
    catch (error) {
      this.uncertainRecords.add(row.id)
      const saved = await this.readUncertainRecord(table, row.id).catch(() => undefined)
      if (isDeepStrictEqual(saved, row)) return
      if (saved !== undefined) this.uncertainRecords.add(row.id)
      throw error
    }
  }

  private rememberPackage(row: PackageRecord): void {
    this.packages.set(row.id, row)
    this.publications.set(publicationKey(row), row.id)
  }

  private async currentPackage(id: string): Promise<PackageRecord | undefined> {
    const current = this.packages.get(id)
    const saved = await this.readUncertainRecord('packages', id)
    if (saved === undefined) return current
    if (!isPackage(saved) || saved.id !== id || (current && publicationKey(current) !== publicationKey(saved))) invalidData()
    this.rememberPackage(saved)
    return saved
  }

  private rememberInstallation(row: InstallationRecord): void {
    const counted = receivedDownload(this.installs.get(row.id))
    this.installs.set(row.id, row)
    const target = installTarget(row)
    if (row.status !== 'removed') this.targets.set(target, row.id)
    else if (this.targets.get(target) === row.id) this.targets.delete(target)
    if (receivedDownload(row) && !counted) increment(this.downloads, row.skillId)
  }

  private async currentInstallation(id: string): Promise<InstallationRecord | undefined> {
    const current = this.installs.get(id)
    const saved = await this.readUncertainRecord('installs', id)
    if (saved === undefined) return current
    if (!isStoredInstallation(saved) || saved.scope === 'global' || saved.id !== id) invalidData()
    const resolved = normalizeInstallation(saved)
    if (current && (installTarget(current) !== installTarget(resolved) || current.skillId !== resolved.skillId)) invalidData()
    this.rememberInstallation(resolved)
    return resolved
  }

  private async ownedInstallation(userId: string, id: string): Promise<InstallationRecord | undefined> {
    const row = await this.currentInstallation(id)
    return row?.status === 'installed' && row.userId === userId ? row : undefined
  }

  private async targetInstallation(key: string): Promise<InstallationRecord | undefined> {
    const id = this.targets.get(key) ?? this.uncertainTargets.get(key)
    if (id === undefined) return
    const row = await this.currentInstallation(id)
    this.uncertainTargets.delete(key)
    if (row && installTarget(row) !== key) invalidData()
    return row
  }

  private validateUsage(row: unknown): StoredUsage {
    if (skillId(row) && this.packages.has(row)) return row
    if (!object(row) || !skillId(row.installationId) || !skillId(row.userId) || !skillId(row.skillId)
      || typeof row.usedAt !== 'number' || !timestamp(row.usedAt)) invalidData()
    const installation = this.installs.get(row.installationId)
    if (!installation || installation.userId !== row.userId || installation.skillId !== row.skillId
      || !receivedDownload(installation)) invalidData()
    return { installationId: row.installationId, userId: row.userId, skillId: row.skillId, usedAt: row.usedAt }
  }

  private rememberUsage(key: string, row: StoredUsage): void {
    this.events.set(key, row)
    increment(this.uses, typeof row === 'string' ? row : row.skillId)
    if (typeof row !== 'string') increment(this.personalUses, row.installationId)
  }

  private summary(row: PackageRecord): MarketSkill {
    return {
      id: row.id, name: row.name, description: row.description, hasIcon: row.icon !== undefined,
      downloads: this.downloads.get(row.id) ?? 0, uses: this.uses.get(row.id) ?? 0,
    }
  }

  private async writeArtifact(row: PackageRecord, artifact: 'archive' | 'icon', bytes: Buffer, expected: BlobDescriptor): Promise<void> {
    const unit = await this.kv.open(binaryUnit(row, artifact))
    try {
      await writeBlob(unit, bytes)
      readBlob((await unit.loadAll()).tables.chunks, expected)
    } finally { await unit.close() }
  }

  private async readArtifact(row: PackageRecord, artifact: 'archive' | 'icon', expected: BlobDescriptor): Promise<Uint8Array> {
    const unit = await this.kv.open(binaryUnit(row, artifact))
    try { return readBlob((await unit.loadAll()).tables.chunks, expected) }
    finally { await unit.close() }
  }

  list(actor?: PublicationActor): Promise<MarketSkill[]> {
    return this.queue(async () => {
      for (const id of this.uncertainRecords) if (this.packages.has(id)) await this.currentPackage(id)
      return [...this.packages.values()]
        .filter(row => row.removedAt === undefined)
        .sort((left, right) => right.createdAt - left.createdAt || left.id.localeCompare(right.id))
        .map(row => ({ ...this.summary(row), ...(actor === undefined ? {} : { canDelete: canRemovePublication(row, actor) }) }))
    })
  }

  /** Persist and verify the complete archive before making its catalog entry visible. */
  publish(input: SkillPublish): Promise<MarketSkill> {
    const { name, description, filename, publisherId } = input
    if (input.zip.byteLength > MAX_PACKAGE_BYTES || (input.icon && input.icon.bytes.byteLength > MAX_ICON_BYTES)) {
      return Promise.reject(new MarketError('PACKAGE_TOO_LARGE', 413))
    }
    const zip = Buffer.from(input.zip)
    const icon = input.icon ? { type: input.icon.type, bytes: Buffer.from(input.icon.bytes) } : undefined
    const release = {
      name, description, filename, publisherId, createdAt: Date.now(), archive: blobDescriptor(zip),
      ...(icon ? { icon: { type: icon.type, ...blobDescriptor(icon.bytes) } } : {}),
    }
    const key = publicationKey(release)
    const row: PackageRecord = { id: catalogId('packages', key), ...release }
    if (!isPackage(row)) return Promise.reject(new MarketError('INVALID_PACKAGE'))

    return this.queue(async () => {
      const prior = await this.currentPackage(this.publications.get(key) ?? row.id)
      if (prior) {
        if (publicationKey(prior) !== key) invalidData()
        if (prior.removedAt !== undefined) throw new MarketError('PUBLICATION_REMOVED', 409)
        return this.summary(prior)
      }

      await this.writeArtifact(row, 'archive', zip, row.archive)
      if (icon && row.icon) await this.writeArtifact(row, 'icon', icon.bytes, row.icon)
      await this.putCatalogRecord('packages', row)
      this.rememberPackage(row)
      return this.summary(row)
    })
  }

  /** Hide a release while retaining its archive and receipts for personal copies. */
  removePublication(id: string, authorize: () => Promise<PublicationActor>): Promise<void> {
    return this.queue(async () => {
      const row = await this.currentPackage(id)
      const actor = await authorize()
      if (!row || row.removedAt !== undefined) throw new MarketError('NOT_FOUND', 404)
      if (!canRemovePublication(row, actor)) throw new MarketError('FORBIDDEN', 403)
      const removed = { ...row, removedAt: Date.now() }
      await this.putCatalogRecord('packages', removed)
      this.rememberPackage(removed)
    })
  }

  /** Return the uploaded bytes with their integrity checked against the catalog. */
  readPackage(id: string): Promise<SkillPackage | undefined> {
    return this.queue(async () => {
      const row = this.packages.get(id)
      if (!row) return undefined
      const { filename, publisherId, createdAt, archive, icon } = row
      return {
        ...this.summary(row), filename, publisherId, createdAt, sha256: archive.sha256, zip: await this.readArtifact(row, 'archive', archive),
        ...(icon ? { icon: { type: icon.type, bytes: await this.readArtifact(row, 'icon', icon) } } : {}),
      }
    })
  }

  /** Read a verified archive for an existing receipt, including removed releases. */
  readArchive(id: string): Promise<Uint8Array | undefined> {
    return this.queue(() => {
      const row = this.packages.get(id)
      return row && this.readArtifact(row, 'archive', row.archive)
    })
  }

  readPublishedArchive(id: string): Promise<Uint8Array | undefined> {
    return this.queue(async () => {
      const row = await this.currentPackage(id)
      return row && row.removedAt === undefined ? this.readArtifact(row, 'archive', row.archive) : undefined
    })
  }

  readIcon(id: string, accountId?: string): Promise<SkillIcon | undefined> {
    return this.queue(async () => {
      const row = await this.currentPackage(id)
      if (!row?.icon) return undefined
      if (row.removedAt !== undefined) {
        if (accountId === undefined) return undefined
        const candidates = [...this.installs.values()].filter(installation =>
          installation.scope === 'personal' && installation.userId === accountId && installation.skillId === id)
        const owned = await Promise.all(candidates.map(installation => this.ownedInstallation(accountId, installation.id)))
        if (!owned.some(Boolean)) return undefined
      }
      return { type: row.icon.type, bytes: await this.readArtifact(row, 'icon', row.icon) }
    })
  }

  /** An active receipt prevents replacing a different release even if its files were removed. */
  verifyInstallationTarget(input: InstallationInput): Promise<void> {
    return this.queue(async () => {
      const row = await this.targetInstallation(installTarget(input))
      if (row && row.status !== 'removed' && (row.skillId !== input.skillId || row.contentDigest !== input.contentDigest)) {
        throw new MarketError('INSTALL_CONFLICT', 409)
      }
    })
  }

  /** Claim a new destination only after its preflight confirms files can be published. */
  reserveInstallation(input: InstallationInput, beforeNewReservation?: () => Promise<void>): Promise<InstallReservation> {
    if (input.scope !== 'project' && input.scope !== 'personal') return Promise.reject(new MarketError('INVALID_INSTALLATION'))
    const key = installTarget(input)
    const row: InstallationRecord = {
      ...input, invocation: { ...input.invocation },
      ...(input.files === undefined ? {} : { files: input.files.map(file => ({ ...file })) }),
      id: catalogId('installs', JSON.stringify([key, input.skillId])), status: 'pending', enabled: false, createdAt: Date.now(),
    }
    if (!isStoredInstallation(row)) return Promise.reject(new MarketError('INVALID_INSTALLATION'))
    return this.queue(async () => {
      const skill = await this.currentPackage(row.skillId)
      if (!skill || skill.removedAt !== undefined) throw new MarketError('SKILL_NOT_FOUND', 404)
      if (skill.name !== row.name || skill.description !== row.description) throw new MarketError('INVALID_INSTALLATION')
      const existing = await this.targetInstallation(key)
      if (existing && existing.status !== 'removed') {
        if (existing.skillId !== row.skillId || existing.contentDigest !== row.contentDigest) throw new MarketError('INSTALL_CONFLICT', 409)
        return { status: existing.status === 'installed' ? 'installed' : 'resume', installation: structuredClone(existing) }
      }
      const prior = existing?.id === row.id ? existing : this.installs.get(row.id)
      if (prior?.installedAt !== undefined) row.installedAt = prior.installedAt
      await beforeNewReservation?.()
      this.uncertainTargets.set(key, row.id)
      await this.putCatalogRecord('installs', row)
      this.uncertainTargets.delete(key)
      this.rememberInstallation(row)
      return { status: 'new', installation: structuredClone(row) }
    })
  }

  /** Confirm after file publication. Repeated confirmations leave downloads unchanged. */
  completeInstallation(id: string): Promise<InstallationRecord> {
    return this.queue(async () => {
      const row = await this.currentInstallation(id)
      if (!row || row.status === 'removed') throw new MarketError('INSTALL_NOT_FOUND', 404)
      if (row.status === 'installed') return structuredClone(row)
      const installed: InstallationRecord = { ...row, status: 'installed', enabled: true, installedAt: Date.now() }
      await this.putCatalogRecord('installs', installed)
      this.rememberInstallation(installed)
      return structuredClone(installed)
    })
  }

  /** Only committed rows enter the runtime skill provider's catalog. */
  installations(userId: string): Promise<InstallationRecord[]> {
    return this.queue(() => [...this.installs.values()]
      .filter(row => row.status === 'installed' && row.userId === userId)
      .map(row => structuredClone(row)))
  }

  installation(userId: string, id: string): Promise<(InstallationRecord & { uses: number }) | undefined> {
    return this.queue(async () => {
      const row = await this.ownedInstallation(userId, id)
      return row && { ...structuredClone(row), uses: this.personalUses.get(id) ?? 0 }
    })
  }

  listPersonal(userId: string): Promise<PersonalSkill[]> {
    return this.queue(() => [...this.installs.values()]
      .filter(row => row.status === 'installed' && row.scope === 'personal' && row.userId === userId)
      .map(row => ({
        id: row.id, skillId: row.skillId, name: row.name, description: row.description,
        hasIcon: this.packages.get(row.skillId)?.icon !== undefined,
        enabled: row.enabled, installedAt: row.installedAt ?? row.createdAt, uses: this.personalUses.get(row.id) ?? 0,
        ...(row.files === undefined ? {} : {
          fileCount: row.files.length, bytes: row.files.reduce((size, file) => size + file.size, 0),
        }),
      }))
      .sort((left, right) => right.installedAt - left.installedAt || left.name.localeCompare(right.name)))
  }

  setInstallationEnabled(userId: string, id: string, enabled: boolean): Promise<InstallationRecord> {
    return this.queue(async () => {
      const row = await this.ownedInstallation(userId, id)
      if (!row || row.scope !== 'personal') throw new MarketError('INSTALL_NOT_FOUND', 404)
      if (row.enabled === enabled) return structuredClone(row)
      const updated = { ...row, enabled }
      await this.putCatalogRecord('installs', updated)
      this.rememberInstallation(updated)
      return structuredClone(updated)
    })
  }

  removeInstallation(userId: string, id: string): Promise<void> {
    return this.queue(async () => {
      const row = await this.currentInstallation(id)
      if (!row || row.userId !== userId || row.scope !== 'personal' || row.status === 'pending') {
        throw new MarketError('INSTALL_NOT_FOUND', 404)
      }
      if (row.status === 'removed') return
      const removed: InstallationRecord = { ...row, status: 'removed', enabled: false }
      await this.putCatalogRecord('installs', removed)
      this.rememberInstallation(removed)
    })
  }

  /** Same source event can be replayed after restart or uncertain acknowledgement. */
  recordUsage(id: string, eventId: string): Promise<void> {
    if (!boundedText(eventId, 2048)) return Promise.reject(new MarketError('INVALID_USAGE'))
    return this.queue(async () => {
      if (!this.packages.has(id)) throw new MarketError('SKILL_NOT_FOUND', 404)
      await this.commitUsage(digest(eventId), id)
    })
  }

  /** Capture the enabled, account-owned receipts when the Host emits an invocation. */
  observeUsage(userId: string, name: string): UsageObservation[] {
    if (this.closing) return []
    const usedAt = Date.now()
    return [...this.installs.values()]
      .filter(row => row.status === 'installed' && row.enabled && row.userId === userId && row.name === name)
      .map(row => ({
        installation: structuredClone(row),
        record: (eventId: string) => this.recordObservedUsage(row, eventId, usedAt),
      }))
  }

  private recordObservedUsage(row: InstallationRecord, eventId: string, usedAt: number): Promise<void> {
    if (!boundedText(eventId, 2048)) return Promise.reject(new MarketError('INVALID_USAGE'))
    return this.queue(() => this.commitUsage(digest(eventId), {
      userId: row.userId, installationId: row.id, skillId: row.skillId, usedAt,
    }))
  }

  private async commitUsage(key: string, row: StoredUsage): Promise<void> {
    const assertSame = (previous: StoredUsage): void => {
      if (typeof previous === 'string' ? previous === (typeof row === 'string' ? row : row.skillId)
        : typeof row !== 'string' && previous.installationId === row.installationId && previous.userId === row.userId) return
      throw new MarketError('USAGE_CONFLICT', 409)
    }
    const read = async (): Promise<StoredUsage | undefined> => {
      const { tables } = await this.catalog.loadAll()
      const saved = tables.usage?.[key]
      return saved === undefined ? undefined : this.validateUsage(saved)
    }
    const recover = (saved: StoredUsage): void => {
      this.rememberUsage(key, saved)
      assertSame(saved)
    }
    const previous = this.events.get(key)
    if (previous !== undefined) return assertSame(previous)
    if (this.uncertainRecords.has(key)) {
      const saved = await read()
      this.uncertainRecords.delete(key)
      if (saved !== undefined) return recover(saved)
    }
    try { await this.catalog.putRecord('usage', key, row) }
    catch (error) {
      this.uncertainRecords.add(key)
      const saved = await read().catch(() => undefined)
      if (saved === undefined) throw error
      this.uncertainRecords.delete(key)
      return recover(saved)
    }
    this.rememberUsage(key, row)
  }

  close(): Promise<void> {
    return this.closing ??= this.tail.then(() => this.catalog.close())
  }
}

/** Storage contract consumed by the central HTTP routes and skill registry. */
export type MarketRepository = Pick<SkillMarketStore,
  'list' | 'publish' | 'removePublication' | 'readArchive' | 'readPublishedArchive' | 'readIcon'
  | 'verifyInstallationTarget' | 'reserveInstallation' | 'completeInstallation' | 'installations'
  | 'installation' | 'listPersonal' | 'setInstallationEnabled' | 'removeInstallation' | 'close'
> & {
  observeUsage(userId: string, name: string): UsageObservation[] | Promise<UsageObservation[]>
}
